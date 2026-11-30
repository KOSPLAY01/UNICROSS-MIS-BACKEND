import { isValidPhoneNumber } from '../records/level.util';
import { BloodGroup, MaritalStatus, Sex, StaffType } from '../generated/prisma/client';
import { toBloodGroupEnum } from '../records/blood-group.util';

export const STATE_ABBREVIATION_MAP: Record<string, string> = {
  AB: 'Abia',
  AD: 'Adamawa',
  AK: 'Akwa Ibom',
  AKS: 'Akwa Ibom',
  AKWAIBOM: 'Akwa Ibom',
  'AKWA IBOM': 'Akwa Ibom',
  AN: 'Anambra',
  BA: 'Bauchi',
  BY: 'Bayelsa',
  BN: 'Benue',
  BO: 'Borno',
  CR: 'Cross River',
  CRS: 'Cross River',
  'CROSS RIVER': 'Cross River',
  'CROSS RIVERS': 'Cross River',
  DT: 'Delta',
  EB: 'Ebonyi',
  ED: 'Edo',
  EK: 'Ekiti',
  EN: 'Enugu',
  FC: 'FCT',
  FCT: 'FCT',
  ABJ: 'FCT',
  ABUJA: 'FCT',
  GM: 'Gombe',
  IM: 'Imo',
  JG: 'Jigawa',
  KD: 'Kaduna',
  KN: 'Kano',
  KT: 'Katsina',
  KASTINA: 'Katsina',
  KB: 'Kebbi',
  KG: 'Kogi',
  KW: 'Kwara',
  LA: 'Lagos',
  LAG: 'Lagos',
  NS: 'Nasarawa',
  NG: 'Niger',
  OG: 'Ogun',
  ON: 'Ondo',
  OS: 'Osun',
  OY: 'Oyo',
  PL: 'Plateau',
  RV: 'Rivers',
  RIV: 'Rivers',
  SO: 'Sokoto',
  TR: 'Taraba',
  YB: 'Yobe',
  ZM: 'Zamfara',
};

export interface CleanedResult<T> {
  value: T | null;
  warning?: string;
  error?: string;
}

export function extractCellPrimitive(raw: unknown): string | number | Date | null {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) return raw;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'boolean') return String(raw);
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if ('result' in obj && obj.result !== undefined) {
      return extractCellPrimitive(obj.result);
    }
    if ('text' in obj && typeof obj.text === 'string') {
      return obj.text;
    }
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText
        .map((part: unknown) =>
          part &&
          typeof part === 'object' &&
          'text' in part &&
          typeof (part as { text?: unknown }).text === 'string'
            ? (part as { text: string }).text
            : '',
        )
        .join('');
    }
  }
  return typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean'
    ? String(raw)
    : JSON.stringify(raw);
}

export function cleanText(
  raw: unknown,
  options: { fieldLabel?: string; stripTrailingDot?: boolean } = {},
): CleanedResult<string> {
  const prim = extractCellPrimitive(raw);
  if (prim === null) return { value: null };
  const rawStr = prim instanceof Date ? prim.toISOString().slice(0, 10) : String(prim);
  if (!rawStr.trim()) return { value: null };

  const hadOuterPad = rawStr !== rawStr.trim();
  const collapsed = rawStr.trim().replace(/\s+/g, ' ');
  const hadMultiSpace = collapsed !== rawStr.trim();

  let cleaned = collapsed;
  let strippedDot = false;
  if (options.stripTrailingDot) {
    const withoutDots = cleaned.replace(/\.+$/g, '').trim();
    if (withoutDots !== cleaned) {
      cleaned = withoutDots;
      strippedDot = true;
    }
  }

  if (!cleaned) return { value: null };

  const fixes: string[] = [];
  if (hadOuterPad || hadMultiSpace) fixes.push('trimmed extra spacing');
  if (strippedDot) fixes.push('removed trailing punctuation');

  const label = options.fieldLabel ?? 'value';
  return {
    value: cleaned,
    warning: fixes.length > 0 ? `${label}: ${fixes.join(' & ')}` : undefined,
  };
}

export function splitCombinedFullName(raw: string): {
  surname: string;
  firstName: string;
  otherNames: string | null;
  warning: string;
} {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx !== -1) {
    const surnamePart = cleaned.slice(0, commaIdx).trim().replace(/\.+$/g, '').trim();
    const givenPart = cleaned
      .slice(commaIdx + 1)
      .trim()
      .replace(/\.+$/g, '')
      .trim();
    const tokens = givenPart.split(/\s+/).filter(Boolean);
    const firstName = tokens[0] ?? '';
    const otherNames = tokens.length > 1 ? tokens.slice(1).join(' ') : null;
    return {
      surname: surnamePart,
      firstName,
      otherNames,
      warning: `Split combined name "${cleaned}" into surname and first name`,
    };
  }

  const tokens = cleaned.replace(/\.+$/g, '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    return {
      surname: tokens[0].replace(/\.+$/g, ''),
      firstName: tokens[1].replace(/\.+$/g, ''),
      otherNames: tokens.length > 2 ? tokens.slice(2).join(' ') : null,
      warning: `Split combined name "${cleaned}" into surname and first name`,
    };
  }

  return {
    surname: tokens[0] ?? '',
    firstName: '',
    otherNames: null,
    warning: `Split combined name "${cleaned}"`,
  };
}

export function excelSerialToIsoDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 90000) {
    return null;
  }
  const utcMs = Date.UTC(1899, 11, 30) + Math.round(serial) * 86_400_000;
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function formatIsoDateParts(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2150) {
    return null;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function cleanImportDate(raw: unknown, fieldLabel: string): CleanedResult<string> {
  const prim = extractCellPrimitive(raw);
  if (prim === null) return { value: null };

  if (prim instanceof Date) {
    if (Number.isNaN(prim.getTime())) {
      return { value: null, error: `${fieldLabel}: invalid date` };
    }
    return { value: prim.toISOString().slice(0, 10) };
  }

  if (typeof prim === 'number') {
    const iso = excelSerialToIsoDate(prim);
    if (!iso) {
      return { value: null, error: `${fieldLabel}: invalid Excel serial date "${prim}"` };
    }
    return {
      value: iso,
      warning: `${fieldLabel}: converted Excel serial date ${prim} to ${iso}`,
    };
  }

  const trimmed = prim.trim();
  if (!trimmed) return { value: null };

  // Pure integer or decimal serial passed as string (e.g. "34151" or "23195")
  if (/^\d{4,6}(\.0+)?$/.test(trimmed)) {
    const serial = Number(trimmed);
    const iso = excelSerialToIsoDate(serial);
    if (!iso) {
      return { value: null, error: `${fieldLabel}: invalid Excel serial date "${trimmed}"` };
    }
    return {
      value: iso,
      warning: `${fieldLabel}: converted Excel serial date ${trimmed} to ${iso}`,
    };
  }

  const normalizedSpaces = trimmed.replace(/\s*([/.-])\s*/g, '$1').replace(/\s+/g, ' ');
  const hadFormattingDiff = normalizedSpaces !== prim;

  // ISO YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(normalizedSpaces);
  if (isoMatch) {
    const iso = formatIsoDateParts(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (!iso) {
      return { value: null, error: `${fieldLabel}: invalid date "${trimmed}"` };
    }
    return {
      value: iso,
      warning: hadFormattingDiff ? `${fieldLabel}: normalized date spacing to ${iso}` : undefined,
    };
  }

  // Day-first DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY (or 2-digit year)
  const dmyMatch = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(normalizedSpaces);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    let year = Number(dmyMatch[3]);
    if (dmyMatch[3].length === 2) {
      year = year >= 30 ? 1900 + year : 2000 + year;
    }
    const iso = formatIsoDateParts(year, month, day);
    if (!iso) {
      return { value: null, error: `${fieldLabel}: invalid date "${trimmed}"` };
    }
    return {
      value: iso,
      warning: `${fieldLabel}: normalized date "${trimmed}" to ${iso}`,
    };
  }

  // DD MMM YYYY
  const dMonY = /^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s-]+(\d{4})$/.exec(normalizedSpaces);
  if (dMonY) {
    const parsed = new Date(`${dMonY[1]} ${dMonY[2]} ${dMonY[3]} UTC`);
    if (!Number.isNaN(parsed.getTime())) {
      const iso = parsed.toISOString().slice(0, 10);
      return {
        value: iso,
        warning: `${fieldLabel}: normalized date "${trimmed}" to ${iso}`,
      };
    }
  }

  return { value: null, error: `${fieldLabel}: unrecognized date format "${trimmed}"` };
}

export function cleanImportPhone(raw: unknown, fieldLabel = 'phone'): CleanedResult<string> {
  const prim = extractCellPrimitive(raw);
  if (prim === null) return { value: null };
  const rawStr = typeof prim === 'number' ? String(Math.trunc(prim)) : String(prim);
  const trimmed = rawStr.trim();
  if (!trimmed) return { value: null };

  const digitsAndPlus = trimmed.replace(/[\s().-]/g, '').replace(/\.+$/g, '');
  let normalized = digitsAndPlus;
  let warning: string | undefined;

  if (/^[789]\d{9}$/.test(digitsAndPlus)) {
    // Lost leading 0 in Excel (e.g. 8064087437 -> +2348064087437)
    normalized = `+234${digitsAndPlus}`;
    warning = `${fieldLabel}: restored leading zero / converted "${trimmed}" to ${normalized}`;
  } else if (/^0[789]\d{9}$/.test(digitsAndPlus)) {
    normalized = `+234${digitsAndPlus.slice(1)}`;
    warning = `${fieldLabel}: normalized "${trimmed}" to ${normalized}`;
  } else if (/^234[789]\d{9}$/.test(digitsAndPlus)) {
    normalized = `+${digitsAndPlus}`;
    warning = `${fieldLabel}: added "+" prefix (${normalized})`;
  } else if (digitsAndPlus !== trimmed) {
    warning = `${fieldLabel}: stripped formatting spaces/symbols`;
  }

  if (!isValidPhoneNumber(normalized)) {
    return { value: null, error: `${fieldLabel}: invalid phone number "${trimmed}"` };
  }

  return { value: normalized, warning };
}

export function resolveStateCandidate(raw: unknown): CleanedResult<string> {
  const res = cleanText(raw, { fieldLabel: 'state', stripTrailingDot: true });
  if (!res.value) return { value: null };

  const cleaned = res.value;
  const upperKey = cleaned
    .toUpperCase()
    .replace(/\s*STATE$/i, '')
    .trim();
  const mapped = STATE_ABBREVIATION_MAP[upperKey];
  if (mapped && mapped.toUpperCase() !== cleaned.toUpperCase()) {
    return {
      value: mapped,
      warning: `state: expanded "${cleaned}" to "${mapped}"`,
    };
  }
  return { value: mapped ?? cleaned, warning: res.warning };
}

export function normalizeLookupKey(raw: string): string {
  return raw.trim().replace(/\.+$/g, '').replace(/\s+/g, ' ').toUpperCase();
}

export function normalizeRankLookupVariants(raw: string): string[] {
  const base = normalizeLookupKey(raw);
  const noDots = raw.replace(/\./g, ' ').trim().replace(/\s+/g, ' ').toUpperCase();
  return base === noDots ? [base] : [base, noDots];
}

export function cleanSexValue(raw: unknown): CleanedResult<Sex> {
  const res = cleanText(raw, { fieldLabel: 'sex', stripTrailingDot: true });
  if (!res.value) return { value: null };
  const upper = res.value.toUpperCase();
  if (upper === 'MALE') return { value: Sex.MALE, warning: res.warning };
  if (upper === 'FEMALE') return { value: Sex.FEMALE, warning: res.warning };
  if (upper === 'M') return { value: Sex.MALE, warning: 'sex: expanded "M" to MALE' };
  if (upper === 'F') return { value: Sex.FEMALE, warning: 'sex: expanded "F" to FEMALE' };
  return { value: null, error: `sex: invalid value "${res.value}"` };
}

export function cleanMaritalStatusValue(raw: unknown): CleanedResult<MaritalStatus> {
  const res = cleanText(raw, { fieldLabel: 'maritalStatus', stripTrailingDot: true });
  if (!res.value) return { value: null };
  const upper = res.value.toUpperCase();
  if (upper in MaritalStatus) {
    return { value: upper as MaritalStatus, warning: res.warning };
  }
  return { value: null, error: `maritalStatus: invalid value "${res.value}"` };
}

export function cleanBloodGroupValue(raw: unknown): CleanedResult<BloodGroup> {
  const res = cleanText(raw, { fieldLabel: 'bloodGroup', stripTrailingDot: true });
  if (!res.value) return { value: null };
  const compact = res.value
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace('POSITIVE', '+')
    .replace('NEGATIVE', '-')
    .replace('+VE', '+')
    .replace('-VE', '-');
  const parsed = toBloodGroupEnum(compact);
  if (!parsed) {
    return { value: null, error: `bloodGroup: invalid value "${res.value}"` };
  }
  const warning =
    compact !== res.value.trim()
      ? `bloodGroup: normalized "${res.value}" to "${compact}"`
      : res.warning;
  return { value: parsed, warning };
}

export function cleanStaffTypeValue(raw: unknown): CleanedResult<StaffType> {
  const res = cleanText(raw, { fieldLabel: 'staffType', stripTrailingDot: true });
  if (!res.value) return { value: null };
  const key = res.value.toUpperCase().replace(/[\s-]+/g, '_');
  if (key === 'ACADEMIC' || key === 'ACADEMIC_STAFF') {
    return {
      value: StaffType.ACADEMIC,
      warning: key !== res.value ? `staffType: normalized "${res.value}" to ACADEMIC` : res.warning,
    };
  }
  if (key === 'LIBRARY' || key === 'LIBRARY_STAFF') {
    return {
      value: StaffType.LIBRARY,
      warning: key !== res.value ? `staffType: normalized "${res.value}" to LIBRARY` : res.warning,
    };
  }
  if (
    key === 'NON_TEACHING' ||
    key === 'NON_TEACHING_STAFF' ||
    key === 'NON_ACADEMIC' ||
    key === 'NON_ACADEMIC_STAFF' ||
    key === 'TECHNOLOGIST' ||
    key === 'TECHNOLOGISTS'
  ) {
    return {
      value: StaffType.NON_TEACHING,
      warning:
        key !== 'NON_TEACHING'
          ? `staffType: normalized "${res.value}" to NON_TEACHING`
          : res.warning,
    };
  }
  return { value: null, error: `staffType: invalid value "${res.value}"` };
}

export function normalizeHeaderKey(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}
