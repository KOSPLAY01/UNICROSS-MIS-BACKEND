export type VerificationEmailPurpose = 'EMAIL_VERIFY' | 'PASSWORD_RESET' | 'CLAIM';

export interface SendVerificationCodeInput {
  to: string;
  code: string;
  purpose: VerificationEmailPurpose;
  expiresMinutes: number;
}

export interface SendRecordApprovedInput {
  to: string;
  recordType: 'STUDENT' | 'STAFF';
}

export interface SendRecordReturnedInput {
  to: string;
  recordType: 'STUDENT' | 'STAFF';
  reason: string;
}

export abstract class MailService {
  abstract sendVerificationCode(input: SendVerificationCodeInput): Promise<void>;
  abstract sendRecordApproved(input: SendRecordApprovedInput): Promise<void>;
  abstract sendRecordReturned(input: SendRecordReturnedInput): Promise<void>;
}
