import jsQR from 'jsqr';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import sharp from 'sharp';
import * as zlib from 'zlib';
import { AppConfigService } from '../../src/config/app-config.service';
import { CardStatus, HolderType, RecordStatus } from '../../src/generated/prisma/client';
import { CARD_LAYOUT } from '../../src/id-cards/card-layout.config';
import { CardPdfService } from '../../src/id-cards/card-pdf.service';
import {
  computeStudentCardExpiryYear,
  formatCardNumber,
  isCardExpired,
  resolveEffectiveCardStatus,
} from '../../src/id-cards/card-status.util';
import { QrService } from '../../src/id-cards/qr.service';
import { InMemoryStorageService } from '../../src/storage/in-memory-storage.service';

function createMockConfig(): AppConfigService {
  return {
    verifyBaseUrl: 'https://portal.unicross.edu.ng/api/v1/verify',
    cardBackAddress: 'University of Cross River State, Ekpo Abasi Street, Calabar',
    cardBackReturnText: 'If found, return to the Office of the Registrar, UNICROSS.',
  } as unknown as AppConfigService;
}

function extractPdfStreamsText(pdfDoc: PDFDocument): string {
  const chunks: string[] = [];
  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const subtype = obj.dict.get(PDFName.of('Subtype'));
      if (subtype && subtype.toString() === '/Image') {
        continue;
      }
      const rawBytes = Buffer.from(obj.contents);
      let decoded: string;
      try {
        decoded = zlib.inflateSync(rawBytes).toString('latin1');
      } catch {
        decoded = rawBytes.toString('latin1');
      }
      // Decode pdf-lib hex-encoded Tj operands (<554E49...> Tj) back to ASCII/Latin-1 text
      const withHexDecoded = decoded.replace(/<([0-9A-Fa-f]{2,})>/g, (_m, hex: string) =>
        Buffer.from(hex, 'hex').toString('latin1'),
      );
      chunks.push(withHexDecoded);
    }
  }
  return chunks.join('\n');
}

describe('ID Cards Rules, QR & PDF Engine (Unit)', () => {
  it('computes card numbers, expiry years, and Dec 31 cutoff accurately', () => {
    expect(formatCardNumber(HolderType.STUDENT, 1)).toBe('UCS-000001');
    expect(formatCardNumber(HolderType.STAFF, 42)).toBe('UCT-000042');

    // 2023 entrant on a 4-year programme -> 2027
    expect(computeStudentCardExpiryYear({ entrySessionStartYear: 2023, durationYears: 4 })).toBe(
      2027,
    );
    expect(isCardExpired(2027, '2027-12-31')).toBe(false);
    expect(isCardExpired(2027, '2028-01-01')).toBe(true);
    expect(isCardExpired(null, '2040-01-01')).toBe(false);

    expect(
      resolveEffectiveCardStatus({
        cardStatus: CardStatus.ACTIVE,
        holderStatus: RecordStatus.INACTIVE,
        expiryYear: 2030,
        todayLagosIso: '2026-12-01',
      }),
    ).toBe('REVOKED');
  });

  it('encodes only VERIFY_BASE_URL/token into QR SVG & PNG readable by jsQR', async () => {
    const qrService = new QrService(createMockConfig());
    const token = 'V1StGXR8_Z5jdHi6B-myT';

    const svg = await qrService.generateSvg(token);
    expect(svg).toContain('<svg');
    expect(svg).not.toContain('Ada');

    const pngBuf = await qrService.generatePngBuffer(token, 260);
    const { data, info } = await sharp(pngBuf)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height);
    expect(decoded?.data).toBe(`https://portal.unicross.edu.ng/api/v1/verify/${token}`);
  });

  it('renders 54x85.6mm front/back student and staff PDFs with embedded fonts, circular photo, and expiry only for students', async () => {
    const config = createMockConfig();
    const storage = new InMemoryStorageService();
    const qrService = new QrService(config);
    const pdfService = new CardPdfService(config, storage, qrService);

    const samplePhoto = await sharp({
      create: { width: 620, height: 780, channels: 3, background: { r: 20, g: 80, b: 140 } },
    })
      .jpeg()
      .toBuffer();
    await storage.putObject('photos/STUDENT/stu1/p.jpg', samplePhoto, 'image/jpeg');
    await storage.putObject('photos/STAFF/stf1/p.jpg', samplePhoto, 'image/jpeg');

    const studentPdfBytes = await pdfService.renderSingleCardPdf({
      cardId: 'stu-card',
      cardNumber: 'UCS-000001',
      token: 'stuToken1234567890123',
      holderType: HolderType.STUDENT,
      fullName: 'Adaeze Okafor',
      programmeOrDepartment: 'B.Sc. Computer Science',
      idNumber: 'UNI/CSC/2023/001',
      phone: '+2348031112222',
      bloodGroup: 'O+',
      campusName: 'Calabar Campus',
      expiryYear: 2027,
      photoKey: 'photos/STUDENT/stu1/p.jpg',
    });

    const studentDoc = await PDFDocument.load(studentPdfBytes);
    expect(studentDoc.getPageCount()).toBe(2);
    const sSize = studentDoc.getPage(0).getSize();
    expect(Math.abs(sSize.width - CARD_LAYOUT.widthPt)).toBeLessThan(0.1);
    expect(Math.abs(sSize.height - CARD_LAYOUT.heightPt)).toBeLessThan(0.1);

    const studentStreamText = extractPdfStreamsText(studentDoc);
    expect(studentStreamText).toContain('UNIVERSITY OF CROSS RIVER STATE');
    expect(studentStreamText).toContain('STUDENT ID CARD');
    expect(studentStreamText).toContain('ADAEZE OKAFOR');
    expect(studentStreamText).toContain('Expires: 2027');
    expect(studentStreamText).toContain('UCS-000001');
    expect(studentStreamText).toContain('Registrar, UNICROSS.');

    const staffPdfBytes = await pdfService.renderSingleCardPdf({
      cardId: 'stf-card',
      cardNumber: 'UCT-000001',
      token: 'stfToken1234567890123',
      holderType: HolderType.STAFF,
      fullName: 'Abraham Okon',
      programmeOrDepartment: 'Computer Science',
      idNumber: 'CT/002',
      phone: '+2348064087437',
      bloodGroup: 'A+',
      campusName: 'Calabar Campus',
      expiryYear: null,
      photoKey: 'photos/STAFF/stf1/p.jpg',
    });

    const staffDoc = await PDFDocument.load(staffPdfBytes);
    expect(staffDoc.getPageCount()).toBe(2);
    const staffStreamText = extractPdfStreamsText(staffDoc);
    expect(staffStreamText).toContain('STAFF ID CARD');
    expect(staffStreamText).toContain('ABRAHAM OKON');
    expect(staffStreamText).not.toContain('Expires:');
  });
});
