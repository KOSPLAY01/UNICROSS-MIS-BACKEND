import {
  cleanBloodGroupValue,
  cleanImportDate,
  cleanImportPhone,
  cleanSexValue,
  cleanStaffTypeValue,
  cleanText,
  excelSerialToIsoDate,
  normalizeRankLookupVariants,
  resolveStateCandidate,
  splitCombinedFullName,
} from '../../src/imports/cleaning.util';
import { computeExtraYears, computeFinalLevel } from '../../src/records/level.util';
import { BloodGroup, Sex, StaffType } from '../../src/generated/prisma/client';

describe('Phase 3 Cleaning & Extra-Year Rules (Unit)', () => {
  it('converts Excel serial dates 34151 and 23195 accurately', () => {
    expect(excelSerialToIsoDate(34151)).toBe('1993-07-01');
    expect(excelSerialToIsoDate(23195)).toBe('1963-07-03');

    const res1 = cleanImportDate(34151, 'dateOfBirth');
    expect(res1.value).toBe('1993-07-01');
    expect(res1.warning).toContain('34151');

    const res2 = cleanImportDate('23195', 'dateOfBirth');
    expect(res2.value).toBe('1963-07-03');
    expect(res2.warning).toContain('23195');
  });

  it('normalizes day/month/year text dates with stray spaces and rejects invalid calendar dates', () => {
    const r1 = cleanImportDate(' 12 / 05 / 1995 ', 'firstAppointmentDate');
    expect(r1.value).toBe('1995-05-12');
    expect(r1.error).toBeUndefined();
    expect(r1.warning).toBeDefined();

    const r2 = cleanImportDate('05 - 08 - 2001', 'confirmationDate');
    expect(r2.value).toBe('2001-08-05');

    const invalid = cleanImportDate('31/02/2000', 'dateOfBirth');
    expect(invalid.value).toBeNull();
    expect(invalid.error).toContain('invalid date');
  });

  it('restores lost leading 0 in phone numbers and stores +234 format', () => {
    const numRes = cleanImportPhone(8064087437, 'phone');
    expect(numRes.value).toBe('+2348064087437');
    expect(numRes.warning).toBeDefined();

    const strRes = cleanImportPhone('0806 408 7437', 'phone');
    expect(strRes.value).toBe('+2348064087437');

    const alreadyIntl = cleanImportPhone('+2348064087437', 'phone');
    expect(alreadyIntl.value).toBe('+2348064087437');
    expect(alreadyIntl.warning).toBeUndefined();
  });

  it('expands Nigerian state abbreviations such as AKS and CRS', () => {
    const aks = resolveStateCandidate('AKS');
    expect(aks.value).toBe('Akwa Ibom');
    expect(aks.warning).toContain('AKS');

    const crs = resolveStateCandidate('CRS');
    expect(crs.value).toBe('Cross River');

    const abj = resolveStateCandidate('ABJ');
    expect(abj.value).toBe('FCT');
  });

  it('strips padding spaces and trailing full stops like "  ABRAHAM.  "', () => {
    const res = cleanText('  ABRAHAM.  ', { fieldLabel: 'firstName', stripTrailingDot: true });
    expect(res.value).toBe('ABRAHAM');
    expect(res.warning).toContain('trimmed');
    expect(res.warning).toContain('trailing punctuation');

    const clean = cleanText('ABRAHAM', { fieldLabel: 'firstName', stripTrailingDot: true });
    expect(clean.value).toBe('ABRAHAM');
    expect(clean.warning).toBeUndefined();
  });

  it('normalizes rank alias lookup variants for SNR LECTURER and SNR. LECTURER', () => {
    expect(normalizeRankLookupVariants('SNR LECTURER')).toContain('SNR LECTURER');
    expect(normalizeRankLookupVariants('SNR. LECTURER')).toContain('SNR LECTURER');
    expect(normalizeRankLookupVariants('  SNR.  LECTURER. ')).toContain('SNR LECTURER');
  });

  it('splits combined SURNAME, FIRSTNAME strings', () => {
    const split = splitCombinedFullName('  OKON,   ABRAHAM   PAUL. ');
    expect(split.surname).toBe('OKON');
    expect(split.firstName).toBe('ABRAHAM');
    expect(split.otherNames).toBe('PAUL');
    expect(split.warning).toContain('Split');
  });

  it('normalizes sex, blood group, and staff type variants', () => {
    expect(cleanSexValue('M').value).toBe(Sex.MALE);
    expect(cleanBloodGroupValue('O +VE').value).toBe(BloodGroup.O_POS);
    expect(cleanStaffTypeValue('Non Teaching').value).toBe(StaffType.NON_TEACHING);
  });

  it('computes extra years across normal, overdue, deferred, and final-level cases', () => {
    // 4-year UTME programme (100 -> 400)
    expect(computeFinalLevel(100, 4)).toBe(400);
    // Inside duration: 2023 entry -> 2026 = year 4 of 4 -> 0 extra years
    expect(
      computeExtraYears({
        currentSessionStartYear: 2026,
        entrySessionStartYear: 2023,
        durationYears: 4,
        deferredYears: 0,
      }),
    ).toBe(0);
    // One year over: 2022 entry -> 2026 = year 5 of 4 -> 1 extra year
    expect(
      computeExtraYears({
        currentSessionStartYear: 2026,
        entrySessionStartYear: 2022,
        durationYears: 4,
        deferredYears: 0,
      }),
    ).toBe(1);
    // Deferred year subtracted: 2022 entry with 1 deferred year -> year 4 of 4 -> 0 extra years
    expect(
      computeExtraYears({
        currentSessionStartYear: 2026,
        entrySessionStartYear: 2022,
        durationYears: 4,
        deferredYears: 1,
      }),
    ).toBe(0);
  });
});
