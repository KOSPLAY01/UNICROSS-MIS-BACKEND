import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import ExcelJS from 'exceljs';
import { decodeXmlEntities, openXlsxWorkbookStream } from '../../src/imports/xlsx-stream.util';

describe('xlsx-stream.util', () => {
  it('decodes named and numeric XML entities', () => {
    expect(decodeXmlEntities('A &amp; B &lt;tag&gt; &quot;hi&apos; &#65; &#x42;')).toBe(
      'A & B <tag> "hi\' A B',
    );
  });

  it('deterministically reads SAMPLE_DATA.xlsx across 25 repeated runs even when sharedStrings trails worksheets', async () => {
    const fixturePath = path.join(process.cwd(), 'test/fixtures/SAMPLE_DATA.xlsx');

    for (let run = 0; run < 25; run += 1) {
      const wb = await openXlsxWorkbookStream(fs.createReadStream(fixturePath));
      try {
        expect(wb.sheets.map((s) => s.name)).toEqual(['STAFF', 'TECHNOOGIST']);

        const firstRows: Array<{ number: number; values: unknown[] }> = [];
        for await (const row of await wb.streamSheetRows(wb.sheets[0])) {
          firstRows.push(row);
        }

        expect(firstRows.length).toBe(6);
        expect(firstRows[0].values[1]).toBe('COMPUTER NO');
        expect(firstRows[0].values[2]).toBe('FIRST NAME');
        expect(firstRows[1].values[1]).toBe('CT/001');
        expect(firstRows[2].values[10]).toBe(34151);
        expect(firstRows[2].values[11]).toBe('ACADEMIC');

        const secondRows: Array<{ number: number; values: unknown[] }> = [];
        for await (const row of await wb.streamSheetRows(wb.sheets[1])) {
          secondRows.push(row);
        }
        expect(secondRows.length).toBe(2);
        expect(secondRows[1].values[1]).toBe('CT/003');
      } finally {
        await wb.close();
      }
    }
  });

  it('handles ExcelJS-generated dates, entities, sparse columns, and early consumer break', async () => {
    const excelWb = new ExcelJS.Workbook();
    const sheet = excelWb.addWorksheet('Students & Staff');
    sheet.addRow(['MATRIC NO', 'FULL NAME', 'DOB', 'NOTES']);
    sheet.getCell('A2').value = '20/001';
    sheet.getCell('B2').value = 'Ada <Obi> & Sons';
    sheet.getCell('C2').value = new Date(Date.UTC(2002, 4, 15));
    sheet.getCell('C2').numFmt = 'yyyy-mm-dd';
    // Leave D2 empty, put data in E2 (column 5) to exercise sparse col references
    sheet.getCell('E2').value = true;
    sheet.addRow(['20/002', 'Bola', new Date(Date.UTC(2001, 0, 1))]);

    const buffer = Buffer.from(await excelWb.xlsx.writeBuffer());

    // Emit tiny 97-byte chunks to force XML tokens and entities across chunk splits.
    async function* tinyChunks(): AsyncGenerator<Buffer> {
      for (let off = 0; off < buffer.length; off += 97) {
        yield buffer.subarray(off, off + 97);
      }
    }

    const wb = await openXlsxWorkbookStream(Readable.from(tinyChunks()));
    try {
      expect(wb.sheets.map((s) => s.name)).toEqual(['Students & Staff']);

      const collected: Array<{ number: number; values: unknown[] }> = [];
      for await (const row of await wb.streamSheetRows(wb.sheets[0])) {
        collected.push(row);
        if (collected.length === 2) break; // early consumer termination
      }

      expect(collected).toHaveLength(2);
      expect(collected[0].values[1]).toBe('MATRIC NO');
      expect(collected[1].values[1]).toBe('20/001');
      expect(collected[1].values[2]).toBe('Ada <Obi> & Sons');
      expect(collected[1].values[3]).toBeInstanceOf(Date);
      expect((collected[1].values[3] as Date).toISOString().slice(0, 10)).toBe('2002-05-15');
      expect(collected[1].values[4]).toBeUndefined();
      expect(collected[1].values[5]).toBe(true);
    } finally {
      await wb.close();
    }
  });
});
