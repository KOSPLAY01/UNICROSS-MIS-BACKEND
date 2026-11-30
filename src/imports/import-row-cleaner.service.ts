import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  AcademicSession,
  Campus,
  EntryMode,
  GuardianRelationship,
  Lga,
  OrgUnit,
  OrgUnitType,
  Programme,
  ProgrammeEntryRule,
  Rank,
  StaffCategory,
  StaffType,
  State,
} from '../generated/prisma/client';
import {
  cleanBloodGroupValue,
  cleanImportDate,
  cleanImportPhone,
  cleanMaritalStatusValue,
  cleanSexValue,
  cleanStaffTypeValue,
  cleanText,
  extractCellPrimitive,
  normalizeLookupKey,
  normalizeRankLookupVariants,
  resolveStateCandidate,
  splitCombinedFullName,
} from './cleaning.util';
import {
  computeExtraYears,
  computeFinalLevel,
  validateStudentLevelInRange,
} from '../records/level.util';
import { ImportRowStatus } from '../generated/prisma/client';

export interface ImportReferenceCatalog {
  campuses: Campus[];
  campusByKey: Map<string, Campus>;
  faculties: OrgUnit[];
  facultyByKey: Map<string, OrgUnit>;
  departments: OrgUnit[];
  departmentsByKey: Map<string, OrgUnit[]>;
  programmes: Programme[];
  programmesByKey: Map<string, Programme[]>;
  entryModes: EntryMode[];
  entryModeByKey: Map<string, EntryMode>;
  entryRules: Map<string, ProgrammeEntryRule>;
  ranks: Rank[];
  ranksByKey: Map<string, Rank[]>;
  rankAliasByKey: Map<string, Rank>;
  categories: StaffCategory[];
  categoryByKey: Map<string, StaffCategory>;
  sessions: AcademicSession[];
  sessionByKey: Map<string, AcademicSession>;
  currentSession: AcademicSession | null;
  states: State[];
  stateByKey: Map<string, State>;
  lgasByStateId: Map<string, Map<string, Lga>>;
}

export interface CleanedRowOutcome {
  status: ImportRowStatus;
  messages: string[];
  normalized: Record<string, unknown> | null;
  dedupeKey: string | null;
}

@Injectable()
export class ImportRowCleanerService {
  constructor(private readonly prisma: PrismaService) {}

  async loadCatalog(): Promise<ImportReferenceCatalog> {
    const [
      campuses,
      orgUnits,
      programmes,
      entryModes,
      entryRules,
      ranks,
      rankAliases,
      categories,
      sessions,
      states,
      lgas,
    ] = await Promise.all([
      this.prisma.campus.findMany({ where: { isActive: true } }),
      this.prisma.orgUnit.findMany({ where: { isActive: true } }),
      this.prisma.programme.findMany({ where: { isActive: true } }),
      this.prisma.entryMode.findMany({ where: { isActive: true } }),
      this.prisma.programmeEntryRule.findMany(),
      this.prisma.rank.findMany({ where: { isActive: true } }),
      this.prisma.rankAlias.findMany({ include: { rank: true } }),
      this.prisma.staffCategory.findMany({ where: { isActive: true } }),
      this.prisma.academicSession.findMany({ where: { isActive: true } }),
      this.prisma.state.findMany(),
      this.prisma.lga.findMany(),
    ]);

    const campusByKey = new Map<string, Campus>();
    for (const c of campuses) {
      campusByKey.set(normalizeLookupKey(c.name), c);
      if (c.code) campusByKey.set(normalizeLookupKey(c.code), c);
    }

    const faculties = orgUnits.filter((o) => o.type === OrgUnitType.FACULTY);
    const facultyByKey = new Map<string, OrgUnit>();
    for (const f of faculties) {
      facultyByKey.set(normalizeLookupKey(f.name), f);
      if (f.code) facultyByKey.set(normalizeLookupKey(f.code), f);
    }

    const departments = orgUnits.filter((o) => o.type === OrgUnitType.DEPARTMENT);
    const departmentsByKey = new Map<string, OrgUnit[]>();
    for (const d of departments) {
      const k1 = normalizeLookupKey(d.name);
      departmentsByKey.set(k1, [...(departmentsByKey.get(k1) ?? []), d]);
      if (d.code) {
        const k2 = normalizeLookupKey(d.code);
        departmentsByKey.set(k2, [...(departmentsByKey.get(k2) ?? []), d]);
      }
    }

    const programmesByKey = new Map<string, Programme[]>();
    for (const p of programmes) {
      const k1 = normalizeLookupKey(p.name);
      programmesByKey.set(k1, [...(programmesByKey.get(k1) ?? []), p]);
      if (p.code) {
        const k2 = normalizeLookupKey(p.code);
        programmesByKey.set(k2, [...(programmesByKey.get(k2) ?? []), p]);
      }
    }

    const entryModeByKey = new Map<string, EntryMode>();
    for (const em of entryModes) {
      entryModeByKey.set(normalizeLookupKey(em.name), em);
      entryModeByKey.set(normalizeLookupKey(em.code), em);
    }

    const entryRuleMap = new Map<string, ProgrammeEntryRule>();
    for (const r of entryRules) {
      entryRuleMap.set(`${r.programmeId}:${r.entryModeId}`, r);
    }

    const ranksByKey = new Map<string, Rank[]>();
    for (const r of ranks) {
      const k = normalizeLookupKey(r.name);
      ranksByKey.set(k, [...(ranksByKey.get(k) ?? []), r]);
    }

    const rankAliasByKey = new Map<string, Rank>();
    for (const alias of rankAliases) {
      if (!alias.rank.isActive) continue;
      for (const variant of normalizeRankLookupVariants(alias.alias)) {
        if (!rankAliasByKey.has(variant)) {
          rankAliasByKey.set(variant, alias.rank);
        }
      }
    }

    const categoryByKey = new Map<string, StaffCategory>();
    for (const cat of categories) {
      categoryByKey.set(normalizeLookupKey(cat.name), cat);
      if (cat.code) categoryByKey.set(normalizeLookupKey(cat.code), cat);
    }

    const sessionByKey = new Map<string, AcademicSession>();
    let currentSession: AcademicSession | null = null;
    for (const s of sessions) {
      sessionByKey.set(normalizeLookupKey(s.label), s);
      sessionByKey.set(String(s.startYear), s);
      if (s.isCurrent) currentSession = s;
    }

    const stateByKey = new Map<string, State>();
    for (const st of states) {
      stateByKey.set(normalizeLookupKey(st.name), st);
      stateByKey.set(normalizeLookupKey(st.code), st);
    }

    const lgasByStateId = new Map<string, Map<string, Lga>>();
    for (const lga of lgas) {
      let stateMap = lgasByStateId.get(lga.stateId);
      if (!stateMap) {
        stateMap = new Map<string, Lga>();
        lgasByStateId.set(lga.stateId, stateMap);
      }
      stateMap.set(normalizeLookupKey(lga.name), lga);
    }

    return {
      campuses,
      campusByKey,
      faculties,
      facultyByKey,
      departments,
      departmentsByKey,
      programmes,
      programmesByKey,
      entryModes,
      entryModeByKey,
      entryRules: entryRuleMap,
      ranks,
      ranksByKey,
      rankAliasByKey,
      categories,
      categoryByKey,
      sessions,
      sessionByKey,
      currentSession,
      states,
      stateByKey,
      lgasByStateId,
    };
  }

  cleanStudentRow(
    raw: Record<string, unknown>,
    catalog: ImportReferenceCatalog,
  ): CleanedRowOutcome {
    const warnings: string[] = [];
    const errors: string[] = [];

    const matricRes = cleanText(raw.matricNumber, {
      fieldLabel: 'matricNumber',
      stripTrailingDot: true,
    });
    if (matricRes.warning) warnings.push(matricRes.warning);
    const matricNumber = matricRes.value?.toUpperCase() ?? null;
    if (!matricNumber) errors.push('Missing required matricNumber');

    const jambRes = cleanText(raw.jambRegNo, {
      fieldLabel: 'jambRegNo',
      stripTrailingDot: true,
    });
    if (jambRes.warning) warnings.push(jambRes.warning);
    const jambRegNo = jambRes.value?.toUpperCase() ?? null;

    const { firstName, middleName, lastName } = this.extractStudentNames(raw, warnings);
    if (!firstName) errors.push('Missing required firstName');
    if (!lastName) errors.push('Missing required lastName');

    const phoneRes = cleanImportPhone(raw.phone, 'phone');
    if (phoneRes.warning) warnings.push(phoneRes.warning);
    if (phoneRes.error) errors.push(phoneRes.error);

    const emailRes = cleanText(raw.email, { fieldLabel: 'email' });
    if (emailRes.warning) warnings.push(emailRes.warning);
    const email = emailRes.value ? emailRes.value.toLowerCase() : null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push(`email: invalid email "${email}"`);
    }

    const addressRes = cleanText(raw.address, { fieldLabel: 'address' });
    if (addressRes.warning) warnings.push(addressRes.warning);

    const sexRes = cleanSexValue(raw.sex);
    if (sexRes.warning) warnings.push(sexRes.warning);
    if (sexRes.error) errors.push(sexRes.error);

    const maritalRes = cleanMaritalStatusValue(raw.maritalStatus);
    if (maritalRes.warning) warnings.push(maritalRes.warning);
    if (maritalRes.error) errors.push(maritalRes.error);

    const bloodRes = cleanBloodGroupValue(raw.bloodGroup);
    if (bloodRes.warning) warnings.push(bloodRes.warning);
    if (bloodRes.error) errors.push(bloodRes.error);

    // Campus
    const campusText = cleanText(raw.campus, { fieldLabel: 'campus', stripTrailingDot: true });
    if (campusText.warning) warnings.push(campusText.warning);
    const campus = campusText.value
      ? (catalog.campusByKey.get(normalizeLookupKey(campusText.value)) ?? null)
      : null;
    if (!campusText.value) {
      errors.push('Missing required campus');
    } else if (!campus) {
      errors.push(`Unmatched campus: "${campusText.value}"`);
    }

    // Faculty & Department (never derived from matricNumber)
    const facultyText = cleanText(raw.faculty, { fieldLabel: 'faculty', stripTrailingDot: true });
    if (facultyText.warning) warnings.push(facultyText.warning);
    let faculty: OrgUnit | null = null;
    if (facultyText.value) {
      faculty = catalog.facultyByKey.get(normalizeLookupKey(facultyText.value)) ?? null;
      if (!faculty) {
        errors.push(`Unmatched faculty: "${facultyText.value}"`);
      }
    }

    const deptText = cleanText(raw.department, {
      fieldLabel: 'department',
      stripTrailingDot: true,
    });
    if (deptText.warning) warnings.push(deptText.warning);
    let department: OrgUnit | null = null;
    if (!deptText.value) {
      errors.push('Missing required department');
    } else {
      const candidates = catalog.departmentsByKey.get(normalizeLookupKey(deptText.value)) ?? [];
      if (candidates.length === 0) {
        errors.push(`Unmatched department: "${deptText.value}"`);
      } else if (faculty) {
        department = candidates.find((d) => d.parentId === faculty.id) ?? null;
        if (!department) {
          errors.push(
            `Department "${deptText.value}" does not belong to faculty "${faculty.name}"`,
          );
        }
      } else {
        department = candidates[0];
      }
    }

    // Programme
    const progText = cleanText(raw.programme, { fieldLabel: 'programme', stripTrailingDot: true });
    if (progText.warning) warnings.push(progText.warning);
    let programme: Programme | null = null;
    if (!progText.value) {
      errors.push('Missing required programme');
    } else {
      const candidates = catalog.programmesByKey.get(normalizeLookupKey(progText.value)) ?? [];
      if (candidates.length === 0) {
        errors.push(`Unmatched programme: "${progText.value}"`);
      } else if (department) {
        programme = candidates.find((p) => p.departmentId === department.id) ?? null;
        if (!programme) {
          errors.push(
            `Programme "${progText.value}" does not belong to department "${department.name}"`,
          );
        }
      } else {
        programme = candidates[0];
      }
    }

    // Entry mode & session
    const emText = cleanText(raw.entryMode, { fieldLabel: 'entryMode', stripTrailingDot: true });
    if (emText.warning) warnings.push(emText.warning);
    const entryMode = emText.value
      ? (catalog.entryModeByKey.get(normalizeLookupKey(emText.value)) ?? null)
      : null;
    if (!emText.value) {
      errors.push('Missing required entryMode');
    } else if (!entryMode) {
      errors.push(`Unmatched entryMode: "${emText.value}"`);
    }

    const sessText = cleanText(raw.entrySession, {
      fieldLabel: 'entrySession',
      stripTrailingDot: true,
    });
    if (sessText.warning) warnings.push(sessText.warning);
    const entrySession = sessText.value
      ? (catalog.sessionByKey.get(normalizeLookupKey(sessText.value)) ?? null)
      : null;
    if (!sessText.value) {
      errors.push('Missing required entrySession');
    } else if (!entrySession) {
      errors.push(`Unmatched entrySession: "${sessText.value}"`);
    }

    // Rule & level
    let level: number | null = null;
    const rawLevel = extractCellPrimitive(raw.level);
    let parsedDeferred = 0;
    const rawDeferred = extractCellPrimitive(raw.deferredYears);
    if (rawDeferred !== null && String(rawDeferred).trim() !== '') {
      const n = Number(String(rawDeferred).trim());
      if (!Number.isInteger(n) || n < 0) {
        errors.push(`deferredYears: invalid non-negative integer "${String(rawDeferred)}"`);
      } else {
        parsedDeferred = n;
      }
    }

    const entryRule =
      programme && entryMode
        ? (catalog.entryRules.get(`${programme.id}:${entryMode.id}`) ?? null)
        : null;
    if (programme && entryMode && !entryRule) {
      errors.push(
        `No entry rule configured for programme "${programme.name}" and entryMode "${entryMode.code}"`,
      );
    }

    if (rawLevel !== null && String(rawLevel).trim() !== '') {
      const lvlStr = String(rawLevel)
        .trim()
        .toUpperCase()
        .replace(/\s*LEVEL$/, '')
        .replace(/L$/, '');
      const parsedLevel = Number(lvlStr);
      if (lvlStr !== String(rawLevel).trim()) {
        warnings.push(`level: normalized "${String(rawLevel)}" to ${lvlStr}`);
      }
      if (!Number.isInteger(parsedLevel)) {
        errors.push(`level: invalid integer "${String(rawLevel)}"`);
      } else if (entryRule) {
        const rangeErr = validateStudentLevelInRange(
          parsedLevel,
          entryRule.startLevel,
          entryRule.durationYears,
        );
        if (rangeErr) {
          errors.push(`level: ${rangeErr}`);
        } else {
          level = parsedLevel;
        }
      } else {
        level = parsedLevel;
      }
    } else if (entryRule) {
      level = entryRule.startLevel;
    }

    // State & LGA
    const { state, lga } = this.resolveStateAndLga(raw, catalog, warnings, errors);

    // Optional Guardian
    const guardians = this.extractStudentGuardian(raw, warnings, errors);

    const extraYears =
      entryRule && entrySession && catalog.currentSession
        ? computeExtraYears({
            currentSessionStartYear: catalog.currentSession.startYear,
            entrySessionStartYear: entrySession.startYear,
            durationYears: entryRule.durationYears,
            deferredYears: parsedDeferred,
          })
        : 0;

    if (errors.length > 0) {
      return {
        status: ImportRowStatus.ERROR,
        messages: [...errors, ...warnings],
        normalized: null,
        dedupeKey: matricNumber,
      };
    }

    return {
      status: warnings.length > 0 ? ImportRowStatus.WARNING : ImportRowStatus.READY,
      messages: warnings,
      dedupeKey: matricNumber,
      normalized: {
        matricNumber,
        jambRegNo,
        firstName,
        middleName,
        lastName,
        phone: phoneRes.value,
        email,
        address: addressRes.value,
        sex: sexRes.value,
        maritalStatus: maritalRes.value,
        bloodGroup: bloodRes.value,
        campusId: campus?.id ?? null,
        programmeId: programme?.id ?? null,
        entryModeId: entryMode?.id ?? null,
        entrySessionId: entrySession?.id ?? null,
        level: level ?? entryRule?.startLevel ?? null,
        extraYears,
        deferredYears: parsedDeferred,
        stateId: state?.id ?? null,
        lgaId: lga?.id ?? null,
        finalLevel: entryRule
          ? computeFinalLevel(entryRule.startLevel, entryRule.durationYears)
          : null,
        guardians,
      },
    };
  }

  cleanStaffRow(
    raw: Record<string, unknown>,
    catalog: ImportReferenceCatalog,
    todayIso: string,
  ): CleanedRowOutcome {
    const warnings: string[] = [];
    const errors: string[] = [];

    const compRes = cleanText(raw.computerNumber, {
      fieldLabel: 'computerNumber',
      stripTrailingDot: true,
    });
    if (compRes.warning) warnings.push(compRes.warning);
    const computerNumber = compRes.value?.toUpperCase() ?? null;
    if (!computerNumber) errors.push('Missing required computerNumber');

    const { firstName, otherNames, surname } = this.extractStaffNames(raw, warnings);
    if (!firstName) errors.push('Missing required firstName');
    if (!surname) errors.push('Missing required surname');

    const phoneRes = cleanImportPhone(raw.phone, 'phone');
    if (phoneRes.warning) warnings.push(phoneRes.warning);
    if (phoneRes.error) errors.push(phoneRes.error);

    const emailRes = cleanText(raw.email, { fieldLabel: 'email' });
    if (emailRes.warning) warnings.push(emailRes.warning);
    const email = emailRes.value ? emailRes.value.toLowerCase() : null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push(`email: invalid email "${email}"`);
    }

    const sexRes = cleanSexValue(raw.sex);
    if (sexRes.warning) warnings.push(sexRes.warning);
    if (sexRes.error) errors.push(sexRes.error);

    const bloodRes = cleanBloodGroupValue(raw.bloodGroup);
    if (bloodRes.warning) warnings.push(bloodRes.warning);
    if (bloodRes.error) errors.push(bloodRes.error);

    const dobRes = cleanImportDate(raw.dateOfBirth, 'dateOfBirth');
    if (dobRes.warning) warnings.push(dobRes.warning);
    if (dobRes.error) errors.push(dobRes.error);

    const firstApptRes = cleanImportDate(raw.firstAppointmentDate, 'firstAppointmentDate');
    if (firstApptRes.warning) warnings.push(firstApptRes.warning);
    if (firstApptRes.error) errors.push(firstApptRes.error);

    const confRes = cleanImportDate(raw.confirmationDate, 'confirmationDate');
    if (confRes.warning) warnings.push(confRes.warning);
    if (confRes.error) errors.push(confRes.error);

    const presentRankRes = cleanImportDate(raw.presentRankDate, 'presentRankDate');
    if (presentRankRes.warning) warnings.push(presentRankRes.warning);
    if (presentRankRes.error) errors.push(presentRankRes.error);

    this.validateStaffDates(
      {
        dateOfBirth: dobRes.value,
        firstAppointmentDate: firstApptRes.value,
        confirmationDate: confRes.value,
        presentRankDate: presentRankRes.value,
        todayIso,
      },
      errors,
    );

    const staffTypeRes = cleanStaffTypeValue(raw.staffType);
    if (staffTypeRes.warning) warnings.push(staffTypeRes.warning);
    if (staffTypeRes.error) errors.push(staffTypeRes.error);
    if (!staffTypeRes.value && !staffTypeRes.error) errors.push('Missing required staffType');
    const staffType = staffTypeRes.value;

    const catText = cleanText(raw.category, { fieldLabel: 'category', stripTrailingDot: true });
    if (catText.warning) warnings.push(catText.warning);
    const category = catText.value
      ? (catalog.categoryByKey.get(normalizeLookupKey(catText.value)) ?? null)
      : null;
    if (!catText.value) {
      errors.push('Missing required category');
    } else if (!category) {
      errors.push(`Unmatched category: "${catText.value}"`);
    }

    const campusText = cleanText(raw.campus, { fieldLabel: 'campus', stripTrailingDot: true });
    if (campusText.warning) warnings.push(campusText.warning);
    const campus = campusText.value
      ? (catalog.campusByKey.get(normalizeLookupKey(campusText.value)) ?? null)
      : null;
    if (!campusText.value) {
      errors.push('Missing required campus');
    } else if (!campus) {
      errors.push(`Unmatched campus: "${campusText.value}"`);
    }

    // Faculty / Department -> orgUnitId
    const facultyText = cleanText(raw.faculty, { fieldLabel: 'faculty', stripTrailingDot: true });
    if (facultyText.warning) warnings.push(facultyText.warning);
    let faculty: OrgUnit | null = null;
    if (facultyText.value) {
      faculty = catalog.facultyByKey.get(normalizeLookupKey(facultyText.value)) ?? null;
      if (!faculty) {
        errors.push(`Unmatched faculty: "${facultyText.value}"`);
      }
    }

    const deptText = cleanText(raw.department, {
      fieldLabel: 'department',
      stripTrailingDot: true,
    });
    if (deptText.warning) warnings.push(deptText.warning);
    let orgUnit: OrgUnit | null = faculty;
    if (deptText.value) {
      const candidates = catalog.departmentsByKey.get(normalizeLookupKey(deptText.value)) ?? [];
      if (candidates.length === 0) {
        errors.push(`Unmatched department: "${deptText.value}"`);
      } else if (faculty) {
        const matched = candidates.find((d) => d.parentId === faculty.id) ?? null;
        if (!matched) {
          errors.push(
            `Department "${deptText.value}" does not belong to faculty "${faculty.name}"`,
          );
        } else {
          orgUnit = matched;
        }
      } else {
        orgUnit = candidates[0];
      }
    } else if (!facultyText.value) {
      errors.push('Missing required faculty or department');
    }

    // Rank & RankAlias
    const rankText = cleanText(raw.rank, { fieldLabel: 'rank' });
    if (rankText.warning) warnings.push(rankText.warning);
    let rank: Rank | null = null;
    if (!rankText.value) {
      errors.push('Missing required rank');
    } else {
      const variants = normalizeRankLookupVariants(rankText.value);
      let matchedAlias: Rank | null = null;
      for (const variant of variants) {
        const aliasTarget = catalog.rankAliasByKey.get(variant);
        if (aliasTarget) {
          matchedAlias = aliasTarget;
          break;
        }
      }

      if (matchedAlias) {
        rank = matchedAlias;
        warnings.push(`Mapped rank alias "${rankText.value}" to "${matchedAlias.name}"`);
      } else {
        const directCandidates = catalog.ranksByKey.get(normalizeLookupKey(rankText.value)) ?? [];
        if (directCandidates.length === 0) {
          errors.push(`Unmatched rank: "${rankText.value}"`);
        } else if (staffType) {
          rank = directCandidates.find((r) => r.track === staffType) ?? directCandidates[0];
        } else {
          rank = directCandidates[0];
        }
      }

      if (rank && staffType && rank.track !== staffType) {
        errors.push(`Rank "${rank.name}" (${rank.track}) does not match staffType ${staffType}`);
      }
    }

    const salaryStructureRes = cleanText(raw.salaryStructure, { fieldLabel: 'salaryStructure' });
    if (salaryStructureRes.warning) warnings.push(salaryStructureRes.warning);
    const gradeLevelRes = cleanText(raw.gradeLevel, { fieldLabel: 'gradeLevel' });
    if (gradeLevelRes.warning) warnings.push(gradeLevelRes.warning);

    const specRes = cleanText(raw.areaOfSpecialization, {
      fieldLabel: 'areaOfSpecialization',
      stripTrailingDot: true,
    });
    if (specRes.warning) warnings.push(specRes.warning);

    const { state, lga } = this.resolveStateAndLga(raw, catalog, warnings, errors);

    // Keep qualifications verbatim as rawText
    const qualPrim = extractCellPrimitive(raw.qualifications);
    const qualificationsRaw: string[] = [];
    if (qualPrim !== null) {
      const qualStr = String(qualPrim).trim();
      if (qualStr) {
        for (const piece of qualStr.split(/\s*[;|]\s*/)) {
          const t = piece.trim();
          if (t) qualificationsRaw.push(t);
        }
      }
    }

    if (errors.length > 0) {
      return {
        status: ImportRowStatus.ERROR,
        messages: [...errors, ...warnings],
        normalized: null,
        dedupeKey: computerNumber,
      };
    }

    return {
      status: warnings.length > 0 ? ImportRowStatus.WARNING : ImportRowStatus.READY,
      messages: warnings,
      dedupeKey: computerNumber,
      normalized: {
        computerNumber,
        firstName,
        otherNames,
        surname,
        phone: phoneRes.value,
        email,
        sex: sexRes.value,
        bloodGroup: bloodRes.value,
        dateOfBirth: dobRes.value,
        staffType: staffType as StaffType,
        categoryId: category?.id ?? null,
        campusId: campus?.id ?? null,
        orgUnitId: orgUnit?.id ?? null,
        rankId: rank?.id ?? null,
        salaryStructure: salaryStructureRes.value ?? rank?.salaryStructure ?? null,
        gradeLevel: gradeLevelRes.value ?? rank?.gradeLevel ?? null,
        firstAppointmentDate: firstApptRes.value,
        confirmationDate: confRes.value,
        presentRankDate: presentRankRes.value,
        areaOfSpecialization: specRes.value,
        stateId: state?.id ?? null,
        lgaId: lga?.id ?? null,
        qualificationsRaw,
      },
    };
  }

  private extractStudentNames(
    raw: Record<string, unknown>,
    warnings: string[],
  ): { firstName: string | null; middleName: string | null; lastName: string | null } {
    const fRes = cleanText(raw.firstName, { fieldLabel: 'firstName', stripTrailingDot: true });
    const mRes = cleanText(raw.middleName, { fieldLabel: 'middleName', stripTrailingDot: true });
    const lRes = cleanText(raw.lastName ?? raw.surname, {
      fieldLabel: 'lastName',
      stripTrailingDot: true,
    });
    if (fRes.warning) warnings.push(fRes.warning);
    if (mRes.warning) warnings.push(mRes.warning);
    if (lRes.warning) warnings.push(lRes.warning);

    let firstName = fRes.value;
    let middleName = mRes.value;
    let lastName = lRes.value;

    const fullNamePrim = extractCellPrimitive(raw.fullName);
    if ((!firstName || !lastName) && fullNamePrim !== null && String(fullNamePrim).trim()) {
      const split = splitCombinedFullName(String(fullNamePrim));
      warnings.push(split.warning);
      lastName = lastName ?? (split.surname || null);
      firstName = firstName ?? (split.firstName || null);
      middleName = middleName ?? split.otherNames;
    } else if (!firstName && lastName && lastName.includes(',')) {
      const split = splitCombinedFullName(lastName);
      warnings.push(split.warning);
      lastName = split.surname || null;
      firstName = split.firstName || null;
      middleName = middleName ?? split.otherNames;
    }

    return { firstName, middleName, lastName };
  }

  private extractStaffNames(
    raw: Record<string, unknown>,
    warnings: string[],
  ): { firstName: string | null; otherNames: string | null; surname: string | null } {
    const fRes = cleanText(raw.firstName, { fieldLabel: 'firstName', stripTrailingDot: true });
    const oRes = cleanText(raw.otherNames ?? raw.middleName, {
      fieldLabel: 'otherNames',
      stripTrailingDot: true,
    });
    const sRes = cleanText(raw.surname ?? raw.lastName, {
      fieldLabel: 'surname',
      stripTrailingDot: true,
    });
    if (fRes.warning) warnings.push(fRes.warning);
    if (oRes.warning) warnings.push(oRes.warning);
    if (sRes.warning) warnings.push(sRes.warning);

    let firstName = fRes.value;
    let otherNames = oRes.value;
    let surname = sRes.value;

    const fullNamePrim = extractCellPrimitive(raw.fullName);
    if ((!firstName || !surname) && fullNamePrim !== null && String(fullNamePrim).trim()) {
      const split = splitCombinedFullName(String(fullNamePrim));
      warnings.push(split.warning);
      surname = surname ?? (split.surname || null);
      firstName = firstName ?? (split.firstName || null);
      otherNames = otherNames ?? split.otherNames;
    } else if (!firstName && surname && surname.includes(',')) {
      const split = splitCombinedFullName(surname);
      warnings.push(split.warning);
      surname = split.surname || null;
      firstName = split.firstName || null;
      otherNames = otherNames ?? split.otherNames;
    }

    return { firstName, otherNames, surname };
  }

  private resolveStateAndLga(
    raw: Record<string, unknown>,
    catalog: ImportReferenceCatalog,
    warnings: string[],
    errors: string[],
  ): { state: State | null; lga: Lga | null } {
    const stateCandidate = resolveStateCandidate(raw.state);
    if (stateCandidate.warning) warnings.push(stateCandidate.warning);

    let state: State | null = null;
    if (stateCandidate.value) {
      state = catalog.stateByKey.get(normalizeLookupKey(stateCandidate.value)) ?? null;
      if (!state) {
        errors.push(`Unmatched state: "${stateCandidate.value}"`);
      }
    }

    const lgaText = cleanText(raw.lga, { fieldLabel: 'lga', stripTrailingDot: true });
    if (lgaText.warning) warnings.push(lgaText.warning);
    let lga: Lga | null = null;
    if (lgaText.value) {
      if (!state) {
        errors.push(`Cannot resolve LGA "${lgaText.value}" without a valid state`);
      } else {
        const lgaMap = catalog.lgasByStateId.get(state.id);
        lga = lgaMap?.get(normalizeLookupKey(lgaText.value)) ?? null;
        if (!lga) {
          errors.push(`Unmatched lga "${lgaText.value}" in state "${state.name}"`);
        }
      }
    }

    return { state, lga };
  }

  private extractStudentGuardian(
    raw: Record<string, unknown>,
    warnings: string[],
    errors: string[],
  ): Array<{
    title: string | null;
    name: string;
    phone: string;
    address: string;
    relationship: GuardianRelationship;
  }> {
    const gTitle = cleanText(raw.guardianTitle, {
      fieldLabel: 'guardianTitle',
      stripTrailingDot: true,
    });
    const gName = cleanText(raw.guardianName, {
      fieldLabel: 'guardianName',
      stripTrailingDot: true,
    });
    const gPhone = cleanImportPhone(raw.guardianPhone, 'guardianPhone');
    const gAddr = cleanText(raw.guardianAddress, { fieldLabel: 'guardianAddress' });
    const gRel = cleanText(raw.guardianRelationship, {
      fieldLabel: 'guardianRelationship',
      stripTrailingDot: true,
    });

    if (gTitle.warning) warnings.push(gTitle.warning);
    if (gName.warning) warnings.push(gName.warning);
    if (gPhone.warning) warnings.push(gPhone.warning);
    if (gPhone.error) errors.push(gPhone.error);
    if (gAddr.warning) warnings.push(gAddr.warning);
    if (gRel.warning) warnings.push(gRel.warning);

    const anyGuardian =
      Boolean(gName.value) || Boolean(gPhone.value) || Boolean(gAddr.value) || Boolean(gRel.value);
    if (!anyGuardian) return [];

    if (!gName.value || !gPhone.value || !gAddr.value) {
      errors.push(
        'Partial guardian details supplied (name, phone, and address are required together)',
      );
      return [];
    }

    const relKey = gRel.value ? gRel.value.toUpperCase() : 'GUARDIAN';
    if (!(relKey in GuardianRelationship)) {
      errors.push(`guardianRelationship: invalid value "${gRel.value}"`);
      return [];
    }

    return [
      {
        title: gTitle.value,
        name: gName.value,
        phone: gPhone.value,
        address: gAddr.value,
        relationship: relKey as GuardianRelationship,
      },
    ];
  }

  private validateStaffDates(
    dates: {
      dateOfBirth: string | null;
      firstAppointmentDate: string | null;
      confirmationDate: string | null;
      presentRankDate: string | null;
      todayIso: string;
    },
    errors: string[],
  ): void {
    const { dateOfBirth, firstAppointmentDate, confirmationDate, presentRankDate, todayIso } =
      dates;

    if (dateOfBirth && dateOfBirth > todayIso) {
      errors.push('dateOfBirth cannot be in the future');
    }
    if (firstAppointmentDate && firstAppointmentDate > todayIso) {
      errors.push('firstAppointmentDate cannot be in the future');
    }
    if (dateOfBirth && firstAppointmentDate) {
      const dob = new Date(`${dateOfBirth}T00:00:00.000Z`);
      const minAppt = new Date(
        Date.UTC(dob.getUTCFullYear() + 18, dob.getUTCMonth(), dob.getUTCDate()),
      );
      if (new Date(`${firstAppointmentDate}T00:00:00.000Z`) < minAppt) {
        errors.push('firstAppointmentDate must be at least 18 years after dateOfBirth');
      }
    }
    if (confirmationDate && firstAppointmentDate && confirmationDate < firstAppointmentDate) {
      errors.push('confirmationDate cannot be before firstAppointmentDate');
    }
    if (presentRankDate) {
      if (presentRankDate > todayIso) {
        errors.push('presentRankDate cannot be in the future');
      }
      if (firstAppointmentDate && presentRankDate < firstAppointmentDate) {
        errors.push('presentRankDate cannot be before firstAppointmentDate');
      }
    }
  }
}
