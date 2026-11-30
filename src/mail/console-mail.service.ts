import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import {
  MailService,
  SendRecordApprovedInput,
  SendRecordReturnedInput,
  SendVerificationCodeInput,
} from './mail.service';
import {
  renderRecordApprovedTemplate,
  renderRecordReturnedTemplate,
  renderVerificationCodeTemplate,
} from './mail.templates';

export interface CapturedMail {
  kind: 'VERIFICATION_CODE' | 'RECORD_APPROVED' | 'RECORD_RETURNED';
  to: string;
  subject: string;
  text: string;
  purpose?: string;
  code?: string;
  reason?: string;
  sentAt: Date;
}

@Injectable()
export class ConsoleMailService extends MailService {
  private readonly logger = new Logger(ConsoleMailService.name);
  private readonly sentMessages: CapturedMail[] = [];

  constructor(private readonly config: AppConfigService) {
    super();
  }

  sendVerificationCode(input: SendVerificationCodeInput): Promise<void> {
    this.logger.log(`Dispatched verification email [purpose=${input.purpose}]`);
    if (this.config.nodeEnv !== 'production') {
      const rendered = renderVerificationCodeTemplate(input);
      this.logger.debug(`Verification code [purpose=${input.purpose}, code=${input.code}]`);
      this.record({
        kind: 'VERIFICATION_CODE',
        to: input.to,
        subject: rendered.subject,
        text: rendered.text,
        purpose: input.purpose,
        code: input.code,
        sentAt: new Date(),
      });
    }
    return Promise.resolve();
  }

  sendRecordApproved(input: SendRecordApprovedInput): Promise<void> {
    this.logger.log(`Dispatched approval notification [recordType=${input.recordType}]`);
    if (this.config.nodeEnv !== 'production') {
      const rendered = renderRecordApprovedTemplate(input);
      this.record({
        kind: 'RECORD_APPROVED',
        to: input.to,
        subject: rendered.subject,
        text: rendered.text,
        sentAt: new Date(),
      });
    }
    return Promise.resolve();
  }

  sendRecordReturned(input: SendRecordReturnedInput): Promise<void> {
    this.logger.log(`Dispatched return notification [recordType=${input.recordType}]`);
    if (this.config.nodeEnv !== 'production') {
      const rendered = renderRecordReturnedTemplate(input);
      this.record({
        kind: 'RECORD_RETURNED',
        to: input.to,
        subject: rendered.subject,
        text: rendered.text,
        reason: input.reason,
        sentAt: new Date(),
      });
    }
    return Promise.resolve();
  }

  getCapturedMessages(): readonly CapturedMail[] {
    return this.sentMessages;
  }

  getLatestCodeFor(email: string, purpose?: string): string | undefined {
    const normalized = email.trim().toLowerCase();
    for (let i = this.sentMessages.length - 1; i >= 0; i--) {
      const msg = this.sentMessages[i];
      if (
        msg.kind === 'VERIFICATION_CODE' &&
        msg.to.toLowerCase() === normalized &&
        (!purpose || msg.purpose === purpose)
      ) {
        return msg.code;
      }
    }
    return undefined;
  }

  clearCaptured(): void {
    this.sentMessages.length = 0;
  }

  private record(entry: CapturedMail): void {
    if (this.sentMessages.length >= 200) {
      this.sentMessages.shift();
    }
    this.sentMessages.push(entry);
  }
}
