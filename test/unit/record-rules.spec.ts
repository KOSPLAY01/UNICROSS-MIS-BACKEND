import { BloodGroup } from '../../src/generated/prisma/client';
import { fromBloodGroupEnum, toBloodGroupEnum } from '../../src/records/blood-group.util';
import {
  computeExtraYears,
  computeFinalLevel,
  isNewStudentEntry,
  isValidPhoneNumber,
  normalizePhoneNumber,
  validateStudentLevelInRange,
} from '../../src/records/level.util';

describe('Phase 2 Record Business Rules', () => {
  it('maps BloodGroup labels to Prisma enums and back', () => {
    expect(toBloodGroupEnum('O+')).toBe(BloodGroup.O_POS);
    expect(toBloodGroupEnum('ab-')).toBe(BloodGroup.AB_NEG);
    expect(toBloodGroupEnum('INVALID')).toBeUndefined();
    expect(fromBloodGroupEnum(BloodGroup.A_POS)).toBe('A+');
    expect(fromBloodGroupEnum(BloodGroup.O_NEG)).toBe('O-');
    expect(fromBloodGroupEnum(null)).toBeNull();
  });

  it('computes finalLevel, extraYears, and validates level bounds', () => {
    expect(computeFinalLevel(100, 4)).toBe(400);
    expect(computeFinalLevel(200, 3)).toBe(400);
    expect(
      computeExtraYears({
        currentSessionStartYear: 2027,
        entrySessionStartYear: 2023,
        durationYears: 4,
        deferredYears: 0,
      }),
    ).toBe(1);
    expect(
      computeExtraYears({
        currentSessionStartYear: 2027,
        entrySessionStartYear: 2023,
        durationYears: 4,
        deferredYears: 1,
      }),
    ).toBe(0);

    expect(validateStudentLevelInRange(200, 100, 4)).toBeNull();
    expect(validateStudentLevelInRange(150, 100, 4)).toMatch(/multiple of 100/);
    expect(validateStudentLevelInRange(100, 200, 3)).toMatch(/between 200 and 400/);
    expect(validateStudentLevelInRange(500, 100, 4)).toMatch(/between 100 and 400/);
  });

  it('detects new vs continuing student entries cleanly', () => {
    expect(
      isNewStudentEntry({
        currentSessionId: 's2',
        currentSessionStartYear: 2026,
        entrySessionId: 's2',
        entrySessionStartYear: 2026,
      }),
    ).toBe(true);
    expect(
      isNewStudentEntry({
        currentSessionId: 's2',
        currentSessionStartYear: 2026,
        entrySessionId: 's1',
        entrySessionStartYear: 2024,
      }),
    ).toBe(false);
  });

  it('normalizes and validates Nigerian and E.164 phone numbers', () => {
    expect(normalizePhoneNumber('0803 123 4567')).toBe('+2348031234567');
    expect(normalizePhoneNumber('2348031234567')).toBe('+2348031234567');
    expect(isValidPhoneNumber('08031234567')).toBe(true);
    expect(isValidPhoneNumber('+2348031234567')).toBe(true);
    expect(isValidPhoneNumber('123')).toBe(false);
  });
});
