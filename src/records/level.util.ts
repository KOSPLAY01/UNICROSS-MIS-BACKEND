export function computeFinalLevel(startLevel: number, durationYears: number): number {
  return startLevel + 100 * (durationYears - 1);
}

export function computeExtraYears(params: {
  currentSessionStartYear: number;
  entrySessionStartYear: number;
  durationYears: number;
  deferredYears: number;
}): number {
  const yearsInProgramme =
    params.currentSessionStartYear - params.entrySessionStartYear + 1 - params.deferredYears;
  return Math.max(0, yearsInProgramme - params.durationYears);
}

export function isNewStudentEntry(params: {
  currentSessionId: string | null | undefined;
  currentSessionStartYear: number | null | undefined;
  entrySessionId: string;
  entrySessionStartYear: number;
}): boolean {
  if (
    !params.currentSessionId ||
    params.currentSessionStartYear === null ||
    params.currentSessionStartYear === undefined
  ) {
    return true;
  }
  if (params.entrySessionId === params.currentSessionId) {
    return true;
  }
  return params.entrySessionStartYear >= params.currentSessionStartYear;
}

export function validateStudentLevelInRange(
  level: number,
  startLevel: number,
  durationYears: number,
): string | null {
  const finalLevel = computeFinalLevel(startLevel, durationYears);
  if (!Number.isInteger(level) || level % 100 !== 0) {
    return 'level must be a multiple of 100';
  }
  if (level < startLevel || level > finalLevel) {
    return `level must be between ${startLevel} and ${finalLevel}`;
  }
  return null;
}

export function normalizePhoneNumber(raw: string): string {
  const stripped = raw.replace(/[\s()-]/g, '');
  if (/^0[789]\d{9}$/.test(stripped)) {
    return `+234${stripped.slice(1)}`;
  }
  if (/^234[789]\d{9}$/.test(stripped)) {
    return `+${stripped}`;
  }
  return stripped;
}

export function isValidPhoneNumber(raw: string): boolean {
  const normalized = normalizePhoneNumber(raw);
  return /^\+[1-9]\d{7,14}$/.test(normalized) || /^\d{10,15}$/.test(normalized);
}
