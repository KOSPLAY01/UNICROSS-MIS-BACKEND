import { Injectable } from '@nestjs/common';
import QRCode from 'qrcode';
import { AppConfigService } from '../config/app-config.service';

@Injectable()
export class QrService {
  constructor(private readonly config: AppConfigService) {}

  buildVerifyUrl(token: string): string {
    return `${this.config.verifyBaseUrl}/${token}`;
  }

  async generateSvg(token: string): Promise<string> {
    const url = this.buildVerifyUrl(token);
    return QRCode.toString(url, {
      type: 'svg',
      errorCorrectionLevel: 'Q',
      margin: 4,
    });
  }

  async generatePngBuffer(token: string, widthPx = 280): Promise<Buffer> {
    const url = this.buildVerifyUrl(token);
    return QRCode.toBuffer(url, {
      type: 'png',
      errorCorrectionLevel: 'Q',
      margin: 4,
      width: widthPx,
    });
  }
}
