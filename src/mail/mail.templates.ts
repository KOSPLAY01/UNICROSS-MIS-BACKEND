import {
  SendRecordApprovedInput,
  SendRecordReturnedInput,
  SendVerificationCodeInput,
} from './mail.service';

export interface RenderedEmailTemplate {
  subject: string;
  text: string;
}

export function renderVerificationCodeTemplate(
  input: SendVerificationCodeInput,
): RenderedEmailTemplate {
  switch (input.purpose) {
    case 'EMAIL_VERIFY':
      return {
        subject: 'UNICROSS MIS Portal — Verify Your Email',
        text: `Your email verification code is ${input.code}. It expires in ${input.expiresMinutes} minutes.`,
      };
    case 'PASSWORD_RESET':
      return {
        subject: 'UNICROSS MIS Portal — Password Reset Code',
        text: `Your password reset code is ${input.code}. It expires in ${input.expiresMinutes} minutes.`,
      };
    case 'CLAIM':
      return {
        subject: 'UNICROSS MIS Portal — Record Claim Verification Code',
        text: `Your record claim verification code is ${input.code}. It expires in ${input.expiresMinutes} minutes.`,
      };
  }
}

export function renderRecordApprovedTemplate(
  input: SendRecordApprovedInput,
): RenderedEmailTemplate {
  const label = input.recordType === 'STUDENT' ? 'student' : 'staff';
  return {
    subject: 'UNICROSS MIS Portal — Record Approved',
    text: `Your ${label} MIS profile has been approved. You can now log in to view your virtual ID card.`,
  };
}

export function renderRecordReturnedTemplate(
  input: SendRecordReturnedInput,
): RenderedEmailTemplate {
  const label = input.recordType === 'STUDENT' ? 'student' : 'staff';
  return {
    subject: 'UNICROSS MIS Portal — Action Required on Your Record',
    text: `Your ${label} MIS profile was returned for updates. Reason: ${input.reason}`,
  };
}
