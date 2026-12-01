import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { StringDecoder } from 'string_decoder';
import * as zlib from 'zlib';

export interface XlsxZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  localHeaderOffset: number;
}

export interface XlsxSheetDescriptor {
  name: string;
  entryPath: string;
}

export interface XlsxStreamRow {
  number: number;
  values: unknown[];
}

export type XmlToken =
  | { type: 'open'; name: string; attrs: Record<string, string>; selfClosing: boolean }
  | { type: 'close'; name: string }
  | { type: 'text'; text: string };

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const ZIP64_SENTINEL_32 = 0xffffffff;

const BUILTIN_DATE_FMT_IDS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51,
  52, 53, 54, 55, 56, 57, 58,
]);

/** Decodes standard and numeric XML character references. */
export function decodeXmlEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, entity: string) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    if (entity.startsWith('#x')) {
      const cp = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    if (entity.startsWith('#')) {
      const cp = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return m;
  });
}

function normalizeZipPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '');
}

function resolveWorkbookTarget(target: string): string {
  const cleaned = normalizeZipPath(target);
  if (cleaned.startsWith('xl/')) return cleaned;
  return `xl/${cleaned.replace(/^\.\//, '')}`;
}

function localTagName(raw: string): string {
  const colon = raw.indexOf(':');
  return colon >= 0 ? raw.slice(colon + 1) : raw;
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrText)) !== null) {
    const key = match[1];
    const value = match[2] !== undefined ? match[2] : (match[3] ?? '');
    attrs[key] = decodeXmlEntities(value);
  }
  return attrs;
}

/** Streams XML tokens deterministically across arbitrary chunk boundaries. */
export async function* iterateXmlTokens(stream: Readable): AsyncGenerator<XmlToken> {
  const decoder = new StringDecoder('utf8');
  let buffer = '';

  const processBuffer = function* (final: boolean): Generator<XmlToken> {
    let pos = 0;
    while (pos < buffer.length) {
      const lt = buffer.indexOf('<', pos);
      if (lt === -1) {
        if (final) {
          const text = decodeXmlEntities(buffer.slice(pos));
          if (text) yield { type: 'text', text };
          pos = buffer.length;
        } else {
          // Hold trailing '&...' sequence across chunks so entities are decoded intact.
          const amp = buffer.lastIndexOf('&');
          if (amp >= pos && buffer.length - amp < 16) {
            const safeEnd = amp;
            if (safeEnd > pos) {
              yield { type: 'text', text: decodeXmlEntities(buffer.slice(pos, safeEnd)) };
            }
            pos = safeEnd;
          } else {
            yield { type: 'text', text: decodeXmlEntities(buffer.slice(pos)) };
            pos = buffer.length;
          }
        }
        break;
      }

      if (lt > pos) {
        yield { type: 'text', text: decodeXmlEntities(buffer.slice(pos, lt)) };
      }

      if (buffer.startsWith('<!--', lt)) {
        const endComment = buffer.indexOf('-->', lt + 4);
        if (endComment === -1) {
          pos = lt;
          break;
        }
        pos = endComment + 3;
        continue;
      }

      if (buffer.startsWith('<![CDATA[', lt)) {
        const endCdata = buffer.indexOf(']]>', lt + 9);
        if (endCdata === -1) {
          pos = lt;
          break;
        }
        const cdataText = buffer.slice(lt + 9, endCdata);
        if (cdataText) yield { type: 'text', text: cdataText };
        pos = endCdata + 3;
        continue;
      }

      // Scan closing '>' respecting quoted attributes.
      let quote: string | null = null;
      let gt = -1;
      for (let i = lt + 1; i < buffer.length; i += 1) {
        const ch = buffer[i];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          gt = i;
          break;
        }
      }

      if (gt === -1) {
        pos = lt;
        break;
      }

      const rawTag = buffer.slice(lt + 1, gt).trim();
      pos = gt + 1;

      if (!rawTag || rawTag.startsWith('?') || rawTag.startsWith('!')) {
        continue;
      }

      if (rawTag.startsWith('/')) {
        const name = localTagName(rawTag.slice(1).trim());
        if (name) yield { type: 'close', name };
        continue;
      }

      const selfClosing = rawTag.endsWith('/');
      const body = selfClosing ? rawTag.slice(0, -1).trimEnd() : rawTag;
      const spaceIdx = body.search(/\s/);
      const fullName = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
      const attrPart = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1);
      yield {
        type: 'open',
        name: localTagName(fullName),
        attrs: attrPart ? parseAttributes(attrPart) : {},
        selfClosing,
      };
    }

    buffer = pos >= buffer.length ? '' : buffer.slice(pos);
  };

  try {
    for await (const chunk of stream) {
      buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk as Buffer);
      yield* processBuffer(false);
    }
    buffer += decoder.end();
    yield* processBuffer(true);
  } finally {
    if (!stream.destroyed) stream.destroy();
  }
}

/** Reads central directory headers from an XLSX ZIP file on disk. */
export async function readZipEntriesIndex(tmpPath: string): Promise<Map<string, XlsxZipEntry>> {
  const fh = await fs.promises.open(tmpPath, 'r');
  try {
    const stat = await fh.stat();
    const fileSize = stat.size;
    const tailLen = Math.min(fileSize, 65557);
    const tailOffset = fileSize - tailLen;
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, tailOffset);

    let eocdPos = -1;
    for (let i = tailLen - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === EOCD_SIG) {
        const commentLen = tail.readUInt16LE(i + 20);
        if (i + 22 + commentLen <= tailLen) {
          eocdPos = i;
          break;
        }
      }
    }
    if (eocdPos === -1) {
      throw new Error('Invalid XLSX archive: missing ZIP end of central directory');
    }

    let cdSize = tail.readUInt32LE(eocdPos + 12);
    let cdOffset = tail.readUInt32LE(eocdPos + 16);

    if (cdSize === ZIP64_SENTINEL_32 || cdOffset === ZIP64_SENTINEL_32) {
      const locatorPos = eocdPos - 20;
      if (locatorPos >= 0 && tail.readUInt32LE(locatorPos) === ZIP64_LOCATOR_SIG) {
        const z64Offset = Number(tail.readBigUInt64LE(locatorPos + 8));
        const z64 = Buffer.alloc(56);
        await fh.read(z64, 0, 56, z64Offset);
        if (z64.readUInt32LE(0) === ZIP64_EOCD_SIG) {
          cdSize = Number(z64.readBigUInt64LE(40));
          cdOffset = Number(z64.readBigUInt64LE(48));
        }
      }
    }

    const cdBuf = Buffer.alloc(cdSize);
    await fh.read(cdBuf, 0, cdSize, cdOffset);

    const entries = new Map<string, XlsxZipEntry>();
    let off = 0;
    while (off + 46 <= cdBuf.length) {
      if (cdBuf.readUInt32LE(off) !== CD_SIG) break;
      const compressionMethod = cdBuf.readUInt16LE(off + 10);
      let compressedSize = cdBuf.readUInt32LE(off + 20);
      const nameLen = cdBuf.readUInt16LE(off + 28);
      const extraLen = cdBuf.readUInt16LE(off + 30);
      const commentLen = cdBuf.readUInt16LE(off + 32);
      let localHeaderOffset = cdBuf.readUInt32LE(off + 42);

      const nameStart = off + 46;
      const extraStart = nameStart + nameLen;
      const rawName = cdBuf.toString('utf8', nameStart, extraStart);
      const name = normalizeZipPath(rawName);

      if (compressedSize === ZIP64_SENTINEL_32 || localHeaderOffset === ZIP64_SENTINEL_32) {
        const uncompressedSentinel = cdBuf.readUInt32LE(off + 24) === ZIP64_SENTINEL_32;
        let exPos = extraStart;
        const exEnd = extraStart + extraLen;
        while (exPos + 4 <= exEnd) {
          const id = cdBuf.readUInt16LE(exPos);
          const sz = cdBuf.readUInt16LE(exPos + 2);
          if (id === 0x0001) {
            let fieldOff = exPos + 4;
            if (uncompressedSentinel) fieldOff += 8;
            if (compressedSize === ZIP64_SENTINEL_32 && fieldOff + 8 <= exPos + 4 + sz) {
              compressedSize = Number(cdBuf.readBigUInt64LE(fieldOff));
              fieldOff += 8;
            }
            if (localHeaderOffset === ZIP64_SENTINEL_32 && fieldOff + 8 <= exPos + 4 + sz) {
              localHeaderOffset = Number(cdBuf.readBigUInt64LE(fieldOff));
            }
            break;
          }
          exPos += 4 + sz;
        }
      }

      if (name) {
        entries.set(name, {
          name,
          compressionMethod,
          compressedSize,
          localHeaderOffset,
        });
      }

      off = nameStart + nameLen + extraLen + commentLen;
    }

    return entries;
  } finally {
    await fh.close();
  }
}

/** Opens an entry inside a ZIP file on disk as a decoded Readable byte stream. */
export async function openZipEntryStream(tmpPath: string, entry: XlsxZipEntry): Promise<Readable> {
  if (entry.compressedSize === 0) {
    return Readable.from([]);
  }

  const fh = await fs.promises.open(tmpPath, 'r');
  let dataStart: number;
  try {
    const lfh = Buffer.alloc(30);
    await fh.read(lfh, 0, 30, entry.localHeaderOffset);
    if (lfh.readUInt32LE(0) !== LFH_SIG) {
      throw new Error(`Invalid XLSX entry header for ${entry.name}`);
    }
    const nameLen = lfh.readUInt16LE(26);
    const extraLen = lfh.readUInt16LE(28);
    dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
  } finally {
    await fh.close();
  }

  const raw = fs.createReadStream(tmpPath, {
    start: dataStart,
    end: dataStart + entry.compressedSize - 1,
  });

  if (entry.compressionMethod === 0) {
    return raw;
  }
  if (entry.compressionMethod === 8) {
    const inflate = zlib.createInflateRaw();
    raw.on('error', (err) => inflate.destroy(err));
    return raw.pipe(inflate);
  }
  throw new Error(
    `Unsupported ZIP compression method ${entry.compressionMethod} for ${entry.name}`,
  );
}

async function parseWorkbookRels(stream: Readable): Promise<Map<string, string>> {
  const rels = new Map<string, string>();
  for await (const tok of iterateXmlTokens(stream)) {
    if (tok.type === 'open' && tok.name === 'Relationship') {
      const id = tok.attrs.Id;
      const target = tok.attrs.Target;
      if (id && target) {
        rels.set(id, resolveWorkbookTarget(target));
      }
    }
  }
  return rels;
}

async function parseWorkbookSheets(
  stream: Readable,
  rels: Map<string, string>,
  entries: Map<string, XlsxZipEntry>,
): Promise<XlsxSheetDescriptor[]> {
  const sheets: XlsxSheetDescriptor[] = [];
  for await (const tok of iterateXmlTokens(stream)) {
    if (tok.type === 'open' && tok.name === 'sheet') {
      const name = tok.attrs.name?.trim() || `Sheet${sheets.length + 1}`;
      const rId = tok.attrs['r:id'] ?? tok.attrs.id ?? '';
      const target = rels.get(rId);
      if (target && entries.has(target)) {
        sheets.push({ name, entryPath: target });
      }
    }
  }
  return sheets;
}

function isDateFormatCode(formatCode: string): boolean {
  const stripped = formatCode
    .replace(/\\./g, '')
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '');
  return /[ymd]/i.test(stripped) || /(h\s*:|:\s*m|m\s*:|:\s*s|am\/pm)/i.test(stripped);
}

async function parseDateStyleIndices(stream: Readable): Promise<Set<number>> {
  const customFmtMap = new Map<number, string>();
  const dateStyleIndices = new Set<number>();
  let inCellXfs = false;
  let xfIndex = 0;

  for await (const tok of iterateXmlTokens(stream)) {
    if (tok.type === 'open') {
      if (tok.name === 'numFmt') {
        const id = Number.parseInt(tok.attrs.numFmtId ?? '', 10);
        const code = tok.attrs.formatCode ?? '';
        if (Number.isFinite(id) && code) customFmtMap.set(id, code);
      } else if (tok.name === 'cellXfs' && !tok.selfClosing) {
        inCellXfs = true;
        xfIndex = 0;
      } else if (inCellXfs && tok.name === 'xf') {
        const numFmtId = Number.parseInt(tok.attrs.numFmtId ?? '0', 10);
        const customCode = customFmtMap.get(numFmtId);
        if (
          BUILTIN_DATE_FMT_IDS.has(numFmtId) ||
          (customCode !== undefined && isDateFormatCode(customCode))
        ) {
          dateStyleIndices.add(xfIndex);
        }
        xfIndex += 1;
      }
    } else if (tok.type === 'close' && tok.name === 'cellXfs') {
      inCellXfs = false;
    }
  }
  return dateStyleIndices;
}

async function parseSharedStrings(stream: Readable): Promise<string[]> {
  const strings: string[] = [];
  let inSi = false;
  let inPhonetic = false;
  let inText = false;
  let current = '';

  for await (const tok of iterateXmlTokens(stream)) {
    if (tok.type === 'open') {
      if (tok.name === 'si' && !tok.selfClosing) {
        inSi = true;
        current = '';
      } else if (tok.name === 'si' && tok.selfClosing) {
        strings.push('');
      } else if (inSi && tok.name === 'rPh' && !tok.selfClosing) {
        inPhonetic = true;
      } else if (inSi && !inPhonetic && tok.name === 't' && !tok.selfClosing) {
        inText = true;
      }
    } else if (tok.type === 'text') {
      if (inSi && inText && !inPhonetic) {
        current += tok.text;
      }
    } else if (tok.type === 'close') {
      if (tok.name === 't') {
        inText = false;
      } else if (tok.name === 'rPh') {
        inPhonetic = false;
      } else if (tok.name === 'si' && inSi) {
        strings.push(current);
        inSi = false;
        inText = false;
        inPhonetic = false;
      }
    }
  }
  return strings;
}

function colRefToOneBasedIndex(cellRef: string | undefined, fallbackCol: number): number {
  if (!cellRef) return fallbackCol;
  let col = 0;
  let hasLetters = false;
  for (let i = 0; i < cellRef.length; i += 1) {
    const code = cellRef.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      hasLetters = true;
      col = col * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      hasLetters = true;
      col = col * 26 + (code - 96);
    } else {
      break;
    }
  }
  return hasLetters ? col : fallbackCol;
}

function excelSerialToDate(serial: number): Date {
  // Excel epoch 1900-01-01 with leap-year 1900 bug matches ExcelJS UTC conversion.
  return new Date(Math.round((serial - 25569) * 86400 * 1000));
}

function decodeCellValue(
  cellType: string | undefined,
  styleIndex: number,
  rawText: string,
  sharedStrings: string[],
  dateStyleIndices: Set<number>,
): unknown {
  if (cellType === 's') {
    const idx = Number.parseInt(rawText.trim(), 10);
    return Number.isFinite(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
  }
  if (cellType === 'inlineStr' || cellType === 'str') {
    return rawText;
  }
  if (cellType === 'b') {
    const trimmed = rawText.trim().toLowerCase();
    return trimmed === '1' || trimmed === 'true';
  }
  if (cellType === 'e') {
    return null;
  }

  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (Number.isNaN(num)) return rawText;
  if (dateStyleIndices.has(styleIndex)) {
    return excelSerialToDate(num);
  }
  return num;
}

async function* streamWorksheetRows(
  stream: Readable,
  sharedStrings: string[],
  dateStyleIndices: Set<number>,
): AsyncGenerator<XlsxStreamRow> {
  let rowNumber = 0;
  let rowValues: unknown[] = [];
  let inRow = false;
  let lastCol = 0;

  let inCell = false;
  let cellCol = 0;
  let cellType: string | undefined;
  let cellStyle = 0;
  let inValue = false;
  let inInlineStr = false;
  let inInlineText = false;
  let valueText = '';
  let inlineText = '';

  for await (const tok of iterateXmlTokens(stream)) {
    if (tok.type === 'open') {
      if (tok.name === 'row') {
        const explicitNum = Number.parseInt(tok.attrs.r ?? '', 10);
        rowNumber = Number.isFinite(explicitNum) ? explicitNum : rowNumber + 1;
        rowValues = [];
        lastCol = 0;
        if (!tok.selfClosing) {
          inRow = true;
        } else {
          yield { number: rowNumber, values: rowValues };
        }
      } else if (inRow && tok.name === 'c') {
        cellCol = colRefToOneBasedIndex(tok.attrs.r, lastCol + 1);
        lastCol = cellCol;
        cellType = tok.attrs.t;
        cellStyle = Number.parseInt(tok.attrs.s ?? '0', 10) || 0;
        valueText = '';
        inlineText = '';
        inValue = false;
        inInlineStr = false;
        inInlineText = false;
        if (!tok.selfClosing) {
          inCell = true;
        }
      } else if (inCell && tok.name === 'v' && !tok.selfClosing) {
        inValue = true;
        valueText = '';
      } else if (inCell && tok.name === 'is' && !tok.selfClosing) {
        inInlineStr = true;
        inlineText = '';
      } else if (inInlineStr && tok.name === 't' && !tok.selfClosing) {
        inInlineText = true;
      }
    } else if (tok.type === 'text') {
      if (inValue) {
        valueText += tok.text;
      } else if (inInlineStr && inInlineText) {
        inlineText += tok.text;
      }
    } else if (tok.type === 'close') {
      if (tok.name === 't') {
        inInlineText = false;
      } else if (tok.name === 'is') {
        inInlineStr = false;
      } else if (tok.name === 'v') {
        inValue = false;
      } else if (tok.name === 'c' && inCell) {
        if (cellType === 'inlineStr') {
          rowValues[cellCol] = inlineText;
        } else if (valueText !== '') {
          rowValues[cellCol] = decodeCellValue(
            cellType,
            cellStyle,
            valueText,
            sharedStrings,
            dateStyleIndices,
          );
        }
        inCell = false;
      } else if (tok.name === 'row' && inRow) {
        inRow = false;
        yield { number: rowNumber, values: rowValues };
      }
    }
  }
}

export interface OpenedXlsxWorkbook {
  sheets: XlsxSheetDescriptor[];
  streamSheetRows(sheet: XlsxSheetDescriptor): Promise<AsyncGenerator<XlsxStreamRow>>;
  close(): Promise<void>;
}

/**
 * Spools an XLSX stream to a temporary file and opens worksheets with deterministic
 * sharedStrings, workbook, and styles ordering (avoiding ExcelJS WorkbookReader's zip-entry race).
 */
export async function openXlsxWorkbookStream(stream: Readable): Promise<OpenedXlsxWorkbook> {
  const tmpPath = path.join(os.tmpdir(), `unicross-xlsx-${crypto.randomUUID()}.xlsx`);
  const close = async () => {
    await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined);
  };

  try {
    await pipeline(stream, fs.createWriteStream(tmpPath));
    const entries = await readZipEntriesIndex(tmpPath);

    const relsEntry = entries.get('xl/_rels/workbook.xml.rels');
    const rels = relsEntry
      ? await parseWorkbookRels(await openZipEntryStream(tmpPath, relsEntry))
      : new Map<string, string>();

    const workbookEntry = entries.get('xl/workbook.xml');
    let sheets = workbookEntry
      ? await parseWorkbookSheets(await openZipEntryStream(tmpPath, workbookEntry), rels, entries)
      : [];

    if (sheets.length === 0) {
      sheets = Array.from(entries.keys())
        .map((entryPath) => {
          const match = /^xl\/worksheets\/sheet(\d+)\.xml$/i.exec(entryPath);
          return match ? { idx: Number.parseInt(match[1], 10), entryPath } : null;
        })
        .filter((x): x is { idx: number; entryPath: string } => x !== null)
        .sort((a, b) => a.idx - b.idx)
        .map((x) => ({ name: `Sheet${x.idx}`, entryPath: x.entryPath }));
    }

    const stylesEntry = entries.get('xl/styles.xml');
    const dateStyleIndices = stylesEntry
      ? await parseDateStyleIndices(await openZipEntryStream(tmpPath, stylesEntry))
      : new Set<number>();

    const sharedStringsEntry = entries.get('xl/sharedStrings.xml');
    const sharedStrings = sharedStringsEntry
      ? await parseSharedStrings(await openZipEntryStream(tmpPath, sharedStringsEntry))
      : [];

    return {
      sheets,
      streamSheetRows: async (sheet: XlsxSheetDescriptor) => {
        const entry = entries.get(sheet.entryPath);
        if (!entry) {
          return (async function* empty() {})();
        }
        const entryStream = await openZipEntryStream(tmpPath, entry);
        return streamWorksheetRows(entryStream, sharedStrings, dateStyleIndices);
      },
      close,
    };
  } catch (err) {
    await close();
    throw err;
  }
}
