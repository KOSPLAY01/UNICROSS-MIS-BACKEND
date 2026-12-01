import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts } from 'pdf-lib';
import sharp from 'sharp';
import { AppConfigService } from '../config/app-config.service';
import { HolderType } from '../generated/prisma/client';
import { StorageService } from '../storage/storage.service';
import { CARD_LAYOUT } from './card-layout.config';
import { QrService } from './qr.service';

export interface PrintableCardData {
  cardId: string;
  cardNumber: string;
  token: string;
  holderType: HolderType;
  fullName: string;
  programmeOrDepartment: string;
  idNumber: string;
  phone: string;
  bloodGroup: string;
  campusName: string;
  expiryYear: number | null;
  photoKey: string;
}

interface SharedDocAssets {
  fontRegular: PDFFont;
  fontBold: PDFFont;
  crestImage: PDFImage | null;
  checkerImage: PDFImage | null;
}

function toWinAnsiSafe(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\xFF]/g, '?');
}

function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const safe = toWinAnsiSafe(text).trim();
  if (!safe) return [];
  const words = safe.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
        current = word;
      } else {
        // Hard-truncate overly long unbroken tokens cleanly
        let cut = word;
        while (cut.length > 1 && font.widthOfTextAtSize(`${cut}...`, fontSize) > maxWidth) {
          cut = cut.slice(0, -1);
        }
        lines.push(`${cut}...`);
        current = '';
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

@Injectable()
export class CardPdfService {
  private circleMaskPngPromise: Promise<Buffer> | null = null;
  private fallbackCheckerPngPromise: Promise<Buffer> | null = null;

  constructor(
    private readonly config: AppConfigService,
    private readonly storage: StorageService,
    private readonly qrService: QrService,
  ) {}

  private getCircleMaskPng(): Promise<Buffer> {
    if (!this.circleMaskPngPromise) {
      const size = CARD_LAYOUT.photo.pixelSize;
      const radius = size / 2;
      const circleMaskSvg = Buffer.from(
        `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><circle cx="${radius}" cy="${radius}" r="${radius}" fill="#ffffff"/></svg>`,
      );
      this.circleMaskPngPromise = sharp(circleMaskSvg).png().toBuffer();
    }
    return this.circleMaskPngPromise;
  }

  private getFallbackCheckerPng(): Promise<Buffer> {
    if (!this.fallbackCheckerPngPromise) {
      // Programmatic light-blue & white checkerboard embedded once per PDF document
      const cellPx = 10;
      const cols = 15;
      const rows = 24;
      const width = cols * cellPx;
      const height = rows * cellPx;
      const raw = Buffer.alloc(width * height * 3);
      for (let y = 0; y < height; y++) {
        const rowIdx = Math.floor(y / cellPx);
        for (let x = 0; x < width; x++) {
          const colIdx = Math.floor(x / cellPx);
          const isBlue = (rowIdx + colIdx) % 2 === 0;
          const idx = (y * width + x) * 3;
          raw[idx] = isBlue ? 235 : 255;
          raw[idx + 1] = isBlue ? 242 : 255;
          raw[idx + 2] = isBlue ? 252 : 255;
        }
      }
      this.fallbackCheckerPngPromise = sharp(raw, {
        raw: { width, height, channels: 3 },
      })
        .png({ compressionLevel: 1 })
        .toBuffer();
    }
    return this.fallbackCheckerPngPromise;
  }

  async cropCircularPhotoPng(photoBuffer: Buffer): Promise<Buffer> {
    const size = CARD_LAYOUT.photo.pixelSize;
    const maskPng = await this.getCircleMaskPng();

    return sharp(photoBuffer)
      .resize(size, size, { fit: 'cover', position: 'centre' })
      .ensureAlpha()
      .composite([{ input: maskPng, blend: 'dest-in' }])
      .png({ compressionLevel: 1 })
      .toBuffer();
  }

  async renderSingleCardPdf(card: PrintableCardData): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    const assets = await this.prepareSharedAssets(pdfDoc);
    await this.appendCardsToDocument(pdfDoc, [card], assets);
    return pdfDoc.save();
  }

  async renderBatchChunkPdf(cards: PrintableCardData[]): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    const assets = await this.prepareSharedAssets(pdfDoc);
    await this.appendCardsToDocument(pdfDoc, cards, assets);
    return pdfDoc.save();
  }

  async mergePdfStreamsToFile(partKeys: string[], outputTmpPath: string): Promise<void> {
    const mergedDoc = await PDFDocument.create();
    for (const partKey of partKeys) {
      const partBuf = await this.storage.getObjectBuffer(partKey);
      const partDoc = await PDFDocument.load(partBuf);
      const copied = await mergedDoc.copyPages(partDoc, partDoc.getPageIndices());
      for (const page of copied) {
        mergedDoc.addPage(page);
      }
    }
    const finalBytes = await mergedDoc.save();
    await fs.promises.writeFile(outputTmpPath, finalBytes);
  }

  private async prepareSharedAssets(pdfDoc: PDFDocument): Promise<SharedDocAssets> {
    const [fontRegular, fontBold] = await Promise.all([
      pdfDoc.embedFont(StandardFonts.Helvetica),
      pdfDoc.embedFont(StandardFonts.HelveticaBold),
    ]);

    const crestImage = await this.tryLoadAssetImage(pdfDoc, 'crest.png');
    const customChecker = await this.tryLoadAssetImage(pdfDoc, 'checker-bg.png');
    const checkerImage =
      customChecker ?? (await pdfDoc.embedPng(await this.getFallbackCheckerPng()));

    return { fontRegular, fontBold, crestImage, checkerImage };
  }

  private async tryLoadAssetImage(pdfDoc: PDFDocument, filename: string): Promise<PDFImage | null> {
    const filePath = path.join(process.cwd(), 'assets', filename);
    if (!fs.existsSync(filePath)) {
      return null;
    }
    try {
      const buf = await fs.promises.readFile(filePath);
      return await pdfDoc.embedPng(buf);
    } catch {
      return null;
    }
  }

  private async appendCardsToDocument(
    pdfDoc: PDFDocument,
    cards: PrintableCardData[],
    assets: SharedDocAssets,
  ): Promise<void> {
    const concurrency = 5;
    for (let i = 0; i < cards.length; i += concurrency) {
      const slice = cards.slice(i, i + concurrency);
      const prepared = await Promise.all(
        slice.map(async (card) => {
          const [rawPhotoBuf, qrPngBuf] = await Promise.all([
            this.storage.getObjectBuffer(card.photoKey),
            this.qrService.generatePngBuffer(card.token, 140),
          ]);
          const circularPhotoPng = await this.cropCircularPhotoPng(rawPhotoBuf);
          return { card, circularPhotoPng, qrPngBuf };
        }),
      );

      for (const item of prepared) {
        const [photoImg, qrImg] = await Promise.all([
          pdfDoc.embedPng(item.circularPhotoPng),
          pdfDoc.embedPng(item.qrPngBuf),
        ]);

        const frontPage = pdfDoc.addPage([CARD_LAYOUT.widthPt, CARD_LAYOUT.heightPt]);
        this.drawFrontPage(frontPage, item.card, photoImg, qrImg, assets);

        const backPage = pdfDoc.addPage([CARD_LAYOUT.widthPt, CARD_LAYOUT.heightPt]);
        this.drawBackPage(backPage, item.card, assets);
      }
    }
  }

  private drawFrontPage(
    page: PDFPage,
    card: PrintableCardData,
    photoImg: PDFImage,
    qrImg: PDFImage,
    assets: SharedDocAssets,
  ): void {
    const { widthPt, heightPt, colors } = CARD_LAYOUT;

    // 1. White base + blue/white checker background (real image or geometric fallback)
    page.drawRectangle({ x: 0, y: 0, width: widthPt, height: heightPt, color: colors.white });
    if (assets.checkerImage) {
      page.drawImage(assets.checkerImage, { x: 0, y: 0, width: widthPt, height: heightPt });
    } else {
      const step = CARD_LAYOUT.checkerCellPt;
      const bodyTop = heightPt - CARD_LAYOUT.headerBandHeight;
      for (let y = CARD_LAYOUT.footerBandHeight; y < bodyTop; y += step) {
        const rowIdx = Math.floor(y / step);
        for (let x = 0; x < widthPt; x += step) {
          const colIdx = Math.floor(x / step);
          if ((rowIdx + colIdx) % 2 === 0) {
            page.drawRectangle({
              x,
              y,
              width: Math.min(step, widthPt - x),
              height: Math.min(step, bodyTop - y),
              color: colors.checkerLight,
            });
          }
        }
      }
    }

    // 2. Top university header band
    page.drawRectangle({
      x: 0,
      y: heightPt - CARD_LAYOUT.headerBandHeight,
      width: widthPt,
      height: CARD_LAYOUT.headerBandHeight,
      color: colors.primaryBlue,
    });

    // Crest (or clearly marked placeholder badge)
    const crestX = CARD_LAYOUT.crest.x;
    const crestY = heightPt - CARD_LAYOUT.crest.yFromTop;
    const crestSize = CARD_LAYOUT.crest.size;
    if (assets.crestImage) {
      page.drawImage(assets.crestImage, {
        x: crestX,
        y: crestY,
        width: crestSize,
        height: crestSize,
      });
    } else {
      const r = crestSize / 2;
      page.drawCircle({
        x: crestX + r,
        y: crestY + r,
        size: r,
        color: colors.white,
        borderColor: colors.gold,
        borderWidth: 1,
      });
      page.drawText('UNICROSS', {
        x: crestX + 2.5,
        y: crestY + r - 1.5,
        size: 3.4,
        font: assets.fontBold,
        color: colors.primaryBlue,
      });
    }

    const titleLines = wrapText(
      'UNIVERSITY OF CROSS RIVER STATE',
      assets.fontBold,
      CARD_LAYOUT.headerTitle.fontSize,
      CARD_LAYOUT.headerTitle.maxWidth,
    );
    let titleY = heightPt - CARD_LAYOUT.headerTitle.yFromTop;
    for (const line of titleLines) {
      page.drawText(line, {
        x: CARD_LAYOUT.headerTitle.x,
        y: titleY,
        size: CARD_LAYOUT.headerTitle.fontSize,
        font: assets.fontBold,
        color: colors.white,
      });
      titleY -= CARD_LAYOUT.headerTitle.lineHeight;
    }

    // 3. Card type banner
    const bannerY = heightPt - CARD_LAYOUT.cardKindBanner.yFromTop;
    page.drawRectangle({
      x: 0,
      y: bannerY,
      width: widthPt,
      height: CARD_LAYOUT.cardKindBanner.height,
      color: colors.accentBlue,
    });
    const kindText = card.holderType === HolderType.STUDENT ? 'STUDENT ID CARD' : 'STAFF ID CARD';
    const kindWidth = assets.fontBold.widthOfTextAtSize(
      kindText,
      CARD_LAYOUT.cardKindBanner.fontSize,
    );
    page.drawText(kindText, {
      x: (widthPt - kindWidth) / 2,
      y: bannerY + 4,
      size: CARD_LAYOUT.cardKindBanner.fontSize,
      font: assets.fontBold,
      color: colors.white,
    });

    // 4. Circular photo
    const photoSize = CARD_LAYOUT.photo.diameter;
    const photoX = (widthPt - photoSize) / 2;
    const photoY = heightPt - CARD_LAYOUT.photo.yFromTop;
    page.drawCircle({
      x: photoX + photoSize / 2,
      y: photoY + photoSize / 2,
      size: photoSize / 2 + 1.2,
      borderColor: colors.primaryBlue,
      borderWidth: 1.2,
      color: colors.white,
    });
    page.drawImage(photoImg, {
      x: photoX,
      y: photoY,
      width: photoSize,
      height: photoSize,
    });

    // 5. Holder details on left column alongside QR at bottom right
    let curY = heightPt - CARD_LAYOUT.details.startYFromTop;
    const xLeft = CARD_LAYOUT.marginX;
    const maxW = CARD_LAYOUT.details.maxTextWidth;

    const nameLines = wrapText(
      card.fullName.toUpperCase(),
      assets.fontBold,
      CARD_LAYOUT.details.nameFontSize,
      widthPt - 2 * CARD_LAYOUT.marginX,
    ).slice(0, 2);
    for (const line of nameLines) {
      page.drawText(line, {
        x: xLeft,
        y: curY,
        size: CARD_LAYOUT.details.nameFontSize,
        font: assets.fontBold,
        color: colors.primaryBlue,
      });
      curY -= 8.5;
    }
    curY -= 2;

    const deptLabel = card.holderType === HolderType.STUDENT ? 'Programme' : 'Department';
    const detailLines: Array<[string, string]> = [
      [deptLabel, card.programmeOrDepartment || '-'],
      [card.holderType === HolderType.STUDENT ? 'Matric No' : 'Staff No', card.idNumber || '-'],
      ['Phone', card.phone || '-'],
      ['Blood Group', card.bloodGroup || '-'],
    ];
    if (card.holderType === HolderType.STUDENT && card.expiryYear !== null) {
      detailLines.push(['Expires', String(card.expiryYear)]);
    }

    for (const [label, value] of detailLines) {
      const combined = label === 'Expires' ? `Expires: ${value}` : `${label}: ${value}`;
      const wrapped = wrapText(
        combined,
        assets.fontRegular,
        CARD_LAYOUT.details.valueFontSize,
        maxW,
      ).slice(0, 2);
      for (const wLine of wrapped) {
        page.drawText(wLine, {
          x: xLeft,
          y: curY,
          size: CARD_LAYOUT.details.valueFontSize,
          font: label === 'Expires' ? assets.fontBold : assets.fontRegular,
          color: colors.darkText,
        });
        curY -= 7.4;
      }
      curY -= 1;
    }

    // 6. Bottom-right QR (~12 mm square)
    page.drawRectangle({
      x: CARD_LAYOUT.qr.x - 1,
      y: CARD_LAYOUT.qr.yFromBottom - 1,
      width: CARD_LAYOUT.qr.size + 2,
      height: CARD_LAYOUT.qr.size + 2,
      color: colors.white,
      borderColor: colors.borderGray,
      borderWidth: 0.5,
    });
    page.drawImage(qrImg, {
      x: CARD_LAYOUT.qr.x,
      y: CARD_LAYOUT.qr.yFromBottom,
      width: CARD_LAYOUT.qr.size,
      height: CARD_LAYOUT.qr.size,
    });

    // 7. Bottom campus tag
    page.drawRectangle({
      x: CARD_LAYOUT.campusTag.x,
      y: CARD_LAYOUT.campusTag.yFromBottom,
      width: CARD_LAYOUT.campusTag.width,
      height: CARD_LAYOUT.campusTag.height,
      color: colors.primaryBlue,
    });
    const campusSafe = toWinAnsiSafe(card.campusName || 'UNICROSS');
    const campusW = assets.fontBold.widthOfTextAtSize(campusSafe, CARD_LAYOUT.campusTag.fontSize);
    page.drawText(campusSafe, {
      x: Math.max(CARD_LAYOUT.campusTag.x + 3, (widthPt - campusW) / 2),
      y: CARD_LAYOUT.campusTag.yFromBottom + 4.5,
      size: CARD_LAYOUT.campusTag.fontSize,
      font: assets.fontBold,
      color: colors.white,
    });
  }

  private drawBackPage(page: PDFPage, card: PrintableCardData, assets: SharedDocAssets): void {
    const { widthPt, heightPt, colors, back } = CARD_LAYOUT;
    const textMaxWidth = widthPt - 2 * back.paddingX;

    page.drawRectangle({ x: 0, y: 0, width: widthPt, height: heightPt, color: colors.white });
    page.drawRectangle({
      x: 0,
      y: heightPt - back.stripeYFromTop,
      width: widthPt,
      height: back.stripeHeight,
      color: colors.primaryBlue,
    });

    page.drawText('UNIVERSITY OF CROSS RIVER STATE', {
      x: back.paddingX,
      y: heightPt - back.headingYFromTop,
      size: back.headingFontSize,
      font: assets.fontBold,
      color: colors.primaryBlue,
    });

    page.drawText(`Card No: ${toWinAnsiSafe(card.cardNumber)}`, {
      x: back.paddingX,
      y: heightPt - back.cardNumberYFromTop,
      size: back.bodyFontSize,
      font: assets.fontBold,
      color: colors.darkText,
    });

    let y = heightPt - back.addressYFromTop;
    const addressLines = wrapText(
      this.config.cardBackAddress,
      assets.fontRegular,
      back.bodyFontSize,
      textMaxWidth,
    );
    for (const line of addressLines) {
      page.drawText(line, {
        x: back.paddingX,
        y,
        size: back.bodyFontSize,
        font: assets.fontRegular,
        color: colors.mutedText,
      });
      y -= back.lineHeight;
    }

    y = heightPt - back.returnTextYFromTop;
    const returnLines = wrapText(
      this.config.cardBackReturnText,
      assets.fontBold,
      back.bodyFontSize,
      textMaxWidth,
    );
    for (const line of returnLines) {
      page.drawText(line, {
        x: back.paddingX,
        y,
        size: back.bodyFontSize,
        font: assets.fontBold,
        color: colors.darkText,
      });
      y -= back.lineHeight;
    }

    page.drawText('Verify authenticity by scanning the front QR code.', {
      x: back.paddingX,
      y: CARD_LAYOUT.marginX + 8,
      size: 5.5,
      font: assets.fontRegular,
      color: colors.mutedText,
    });
  }
}
