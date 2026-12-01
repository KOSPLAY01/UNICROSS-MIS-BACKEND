import { CardStatus, HolderType, RecordStatus } from '../generated/prisma/client';

export function formatCardNumber(holderType: HolderType, seq: number): string {
  const prefix = holderType === HolderType.STUDENT ? 'UCS' : 'UCT';
  return `${prefix}-${String(seq).padStart(6, '0')}`;
}

export function computeStudentCardExpiryYear(params: {
  entrySessionStartYear: number | null | undefined;
  durationYears: number | null | undefined;
}): number | null {
  if (
    params.entrySessionStartYear === null ||
    params.entrySessionStartYear === undefined ||
    params.durationYears === null ||
    params.durationYears === undefined
  ) {
    return null;
  }
  return params.entrySessionStartYear + params.durationYears;
}

/**
 * Student ID card remains valid through 31 December of expiryYear in Africa/Lagos,
 * becoming expired starting 01 January of expiryYear + 1.
 */
export function isCardExpired(expiryYear: number | null, todayLagosIso: string): boolean {
  if (expiryYear === null || expiryYear === undefined) {
    return false;
  }
  return todayLagosIso > `${expiryYear}-12-31`;
}

export function resolveEffectiveCardStatus(params: {
  cardStatus: CardStatus;
  holderStatus: RecordStatus | null | undefined;
  expiryYear: number | null;
  todayLagosIso: string;
}): 'VALID' | 'EXPIRED' | 'REVOKED' {
  if (params.cardStatus === CardStatus.REVOKED || params.cardStatus === CardStatus.REPLACED) {
    return 'REVOKED';
  }
  if (params.holderStatus === RecordStatus.INACTIVE) {
    return 'REVOKED';
  }
  if (params.cardStatus === CardStatus.EXPIRED) {
    return 'EXPIRED';
  }
  if (isCardExpired(params.expiryYear, params.todayLagosIso)) {
    return 'EXPIRED';
  }
  return 'VALID';
}

export function buildHolderFullName(parts: Array<string | null | undefined>): string {
  return parts
    .map((p) => (p ?? '').trim())
    .filter(Boolean)
    .join(' ');
}
