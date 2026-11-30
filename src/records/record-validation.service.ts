import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { ClockService } from '../common/clock/clock.service';
import { BloodGroup, OrgUnitType, Prisma, StaffType } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { toBloodGroupEnum } from './blood-group.util';
import { GuardianInputDto, StaffQualificationInputDto } from './dto/profile-inputs.dto';
import {
  computeExtraYears,
  isNewStudentEntry,
  isValidPhoneNumber,
  normalizePhoneNumber,
  validateStudentLevelInRange,
} from './level.util';
import { StaffWithDetails, StudentWithDetails } from './record-serializer.service';

export type ValidationMode = 'draft' | 'submit' | 'admin-create' | 'admin-update';

export interface StudentInputShape {
  matricNumber?: string | null;
  jambRegNo?: string | null;
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  sex?: StudentWithDetails['sex'];
  maritalStatus?: StudentWithDetails['maritalStatus'];
  bloodGroup?: string | null;
  campusId?: string | null;
  facultyId?: string | null;
  departmentId?: string | null;
  programmeId?: string | null;
  entryModeId?: string | null;
  entrySessionId?: string | null;
  level?: number | null;
  deferredYears?: number | null;
  stateId?: string | null;
  lgaId?: string | null;
  guardians?: GuardianInputDto[];
}

export interface StaffInputShape {
  computerNumber?: string | null;
  firstName?: string | null;
  otherNames?: string | null;
  surname?: string | null;
  phone?: string | null;
  email?: string | null;
  sex?: StaffWithDetails['sex'];
  bloodGroup?: string | null;
  dateOfBirth?: string | null;
  staffType?: StaffType | null;
  categoryId?: string | null;
  campusId?: string | null;
  facultyId?: string | null;
  orgUnitId?: string | null;
  rankId?: string | null;
  salaryStructure?: string | null;
  gradeLevel?: string | null;
  firstAppointmentDate?: string | null;
  confirmationDate?: string | null;
  presentRankDate?: string | null;
  areaOfSpecialization?: string | null;
  stateId?: string | null;
  lgaId?: string | null;
  qualifications?: StaffQualificationInputDto[];
}

export interface ValidatedStudentMutation {
  data: Prisma.StudentUncheckedUpdateInput;
  guardians?: GuardianInputDto[];
}

export interface ValidatedStaffMutation {
  data: Prisma.StaffUncheckedUpdateInput;
  qualifications?: StaffQualificationInputDto[];
}

function emptyToNull(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function parseIsoDateOnly(raw: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim().slice(0, 10));
  if (!match) return null;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

@Injectable()
export class RecordValidationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async validateStudent(
    input: StudentInputShape,
    existing: StudentWithDetails | null,
    mode: ValidationMode,
  ): Promise<ValidatedStudentMutation> {
    const problems: string[] = [];
    const data: Prisma.StudentUncheckedUpdateInput = {};

    const matricNumber =
      input.matricNumber !== undefined ? emptyToNull(input.matricNumber) : undefined;
    const jambRegNo = input.jambRegNo !== undefined ? emptyToNull(input.jambRegNo) : undefined;
    const firstName = input.firstName !== undefined ? emptyToNull(input.firstName) : undefined;
    const middleName = input.middleName !== undefined ? emptyToNull(input.middleName) : undefined;
    const lastName = input.lastName !== undefined ? emptyToNull(input.lastName) : undefined;
    const address = input.address !== undefined ? emptyToNull(input.address) : undefined;
    const email =
      input.email !== undefined
        ? input.email === null
          ? null
          : input.email.trim().toLowerCase()
        : undefined;

    let phone: string | null | undefined = undefined;
    if (input.phone !== undefined) {
      if (input.phone === null || input.phone.trim() === '') {
        phone = null;
      } else if (!isValidPhoneNumber(input.phone)) {
        problems.push('phone must be a valid phone number');
      } else {
        phone = normalizePhoneNumber(input.phone);
      }
    }

    let bloodGroup: BloodGroup | null | undefined = undefined;
    if (input.bloodGroup !== undefined) {
      if (input.bloodGroup === null) {
        bloodGroup = null;
      } else {
        const parsed = toBloodGroupEnum(input.bloodGroup);
        if (!parsed) {
          problems.push('bloodGroup is invalid');
        } else {
          bloodGroup = parsed;
        }
      }
    }

    if (matricNumber) {
      const conflict = await this.prisma.student.findFirst({
        where: {
          matricNumber: { equals: matricNumber, mode: 'insensitive' },
          ...(existing ? { id: { not: existing.id } } : {}),
        },
        select: { id: true },
      });
      if (conflict) {
        throw new ConflictException('matricNumber is already registered to another student');
      }
    }

    if (jambRegNo) {
      const conflict = await this.prisma.student.findFirst({
        where: {
          jambRegNo: { equals: jambRegNo, mode: 'insensitive' },
          ...(existing ? { id: { not: existing.id } } : {}),
        },
        select: { id: true },
      });
      if (conflict) {
        throw new ConflictException('jambRegNo is already registered to another student');
      }
    }

    let normalizedGuardians: GuardianInputDto[] | undefined = undefined;
    if (input.guardians !== undefined) {
      normalizedGuardians = [];
      for (const [idx, g] of input.guardians.entries()) {
        if (!isValidPhoneNumber(g.phone)) {
          problems.push(`guardians[${idx}].phone must be a valid phone number`);
        } else {
          normalizedGuardians.push({
            ...g,
            title: emptyToNull(g.title) ?? null,
            name: g.name.trim(),
            phone: normalizePhoneNumber(g.phone),
            address: g.address.trim(),
          });
        }
      }
    }

    const effectiveCampusId =
      input.campusId !== undefined ? input.campusId : (existing?.campusId ?? null);
    const effectiveProgrammeId =
      input.programmeId !== undefined ? input.programmeId : (existing?.programmeId ?? null);
    const effectiveEntryModeId =
      input.entryModeId !== undefined ? input.entryModeId : (existing?.entryModeId ?? null);
    const effectiveEntrySessionId =
      input.entrySessionId !== undefined
        ? input.entrySessionId
        : (existing?.entrySessionId ?? null);
    const effectiveStateId =
      input.stateId !== undefined ? input.stateId : (existing?.stateId ?? null);
    const effectiveLgaId = input.lgaId !== undefined ? input.lgaId : (existing?.lgaId ?? null);
    const effectiveDeferredYears =
      input.deferredYears !== undefined
        ? (input.deferredYears ?? 0)
        : (existing?.deferredYears ?? 0);

    // Reference checks
    if (input.campusId) {
      const campus = await this.prisma.campus.findUnique({
        where: { id: input.campusId },
        select: { id: true, isActive: true },
      });
      if (!campus || !campus.isActive) {
        problems.push('campusId must reference an active campus');
      }
    }

    let facultyUnit: { id: string; type: OrgUnitType; isActive: boolean } | null = null;
    if (input.facultyId) {
      facultyUnit = await this.prisma.orgUnit.findUnique({
        where: { id: input.facultyId },
        select: { id: true, type: true, isActive: true },
      });
      if (!facultyUnit || facultyUnit.type !== OrgUnitType.FACULTY || !facultyUnit.isActive) {
        problems.push('facultyId must reference an active faculty');
      }
    }

    let deptUnit: {
      id: string;
      type: OrgUnitType;
      parentId: string | null;
      isActive: boolean;
    } | null = null;
    if (input.departmentId) {
      deptUnit = await this.prisma.orgUnit.findUnique({
        where: { id: input.departmentId },
        select: { id: true, type: true, parentId: true, isActive: true },
      });
      if (!deptUnit || deptUnit.type !== OrgUnitType.DEPARTMENT || !deptUnit.isActive) {
        problems.push('departmentId must reference an active department');
      } else if (facultyUnit && deptUnit.parentId !== facultyUnit.id) {
        problems.push('departmentId does not belong to the specified facultyId');
      }
    }

    let programme: {
      id: string;
      isActive: boolean;
      departmentId: string;
      department: { parentId: string | null; isActive: boolean };
    } | null = null;
    if (effectiveProgrammeId) {
      programme = await this.prisma.programme.findUnique({
        where: { id: effectiveProgrammeId },
        select: {
          id: true,
          isActive: true,
          departmentId: true,
          department: { select: { parentId: true, isActive: true } },
        },
      });
      if (
        !programme ||
        (input.programmeId && (!programme.isActive || !programme.department.isActive))
      ) {
        problems.push('programmeId must reference an active programme');
      } else {
        if (deptUnit && programme.departmentId !== deptUnit.id) {
          problems.push('programmeId does not belong to the specified departmentId');
        }
        if (facultyUnit && programme.department.parentId !== facultyUnit.id) {
          problems.push('programmeId does not belong to the specified facultyId');
        }
      }
    }

    if (input.entryModeId) {
      const entryMode = await this.prisma.entryMode.findUnique({
        where: { id: input.entryModeId },
        select: { id: true, isActive: true },
      });
      if (!entryMode || !entryMode.isActive) {
        problems.push('entryModeId must reference an active entry mode');
      }
    }

    let entryRule: { startLevel: number; durationYears: number; isActive: boolean } | null = null;
    if (effectiveProgrammeId && effectiveEntryModeId) {
      entryRule = await this.prisma.programmeEntryRule.findUnique({
        where: {
          programmeId_entryModeId: {
            programmeId: effectiveProgrammeId,
            entryModeId: effectiveEntryModeId,
          },
        },
        select: { startLevel: true, durationYears: true, isActive: true },
      });
      if (!entryRule || !entryRule.isActive) {
        problems.push('No active programme entry rule matches programmeId and entryModeId');
      }
    }

    let entrySession: {
      id: string;
      startYear: number;
      isCurrent: boolean;
      isActive: boolean;
    } | null = null;
    if (effectiveEntrySessionId) {
      entrySession = await this.prisma.academicSession.findUnique({
        where: { id: effectiveEntrySessionId },
        select: { id: true, startYear: true, isCurrent: true, isActive: true },
      });
      if (!entrySession || (input.entrySessionId && !entrySession.isActive)) {
        problems.push('entrySessionId must reference an active academic session');
      }
    }

    if (input.stateId) {
      const state = await this.prisma.state.findUnique({
        where: { id: input.stateId },
        select: { id: true },
      });
      if (!state) {
        problems.push('stateId must reference a valid state');
      }
    }

    if (effectiveLgaId) {
      const lga = await this.prisma.lga.findUnique({
        where: { id: effectiveLgaId },
        select: { id: true, stateId: true },
      });
      if (!lga) {
        problems.push('lgaId must reference a valid LGA');
      } else if (effectiveStateId && lga.stateId !== effectiveStateId) {
        problems.push('lgaId does not belong to stateId');
      }
    }

    const currentSession = await this.prisma.academicSession.findFirst({
      where: { isCurrent: true },
      select: { id: true, startYear: true },
    });

    // Level & extra-years rules
    let resolvedLevel: number | null | undefined = input.level;
    const candidateLevel = input.level !== undefined ? input.level : (existing?.level ?? null);

    if (mode === 'submit' || mode === 'admin-create') {
      const effMatric =
        matricNumber !== undefined ? matricNumber : (existing?.matricNumber ?? null);
      const effFirst = firstName !== undefined ? firstName : (existing?.firstName ?? null);
      const effLast = lastName !== undefined ? lastName : (existing?.lastName ?? null);
      const effPhone = phone !== undefined ? phone : (existing?.phone ?? null);
      const effEmail = email !== undefined ? email : (existing?.email ?? null);
      const effAddress = address !== undefined ? address : (existing?.address ?? null);
      const effSex = input.sex !== undefined ? input.sex : (existing?.sex ?? null);
      const effMarital =
        input.maritalStatus !== undefined ? input.maritalStatus : (existing?.maritalStatus ?? null);
      const effBlood = bloodGroup !== undefined ? bloodGroup : (existing?.bloodGroup ?? null);
      const effGuardians =
        normalizedGuardians !== undefined ? normalizedGuardians : (existing?.guardians ?? []);

      if (!effMatric) problems.push('matricNumber is required');
      if (!effFirst) problems.push('firstName is required');
      if (!effLast) problems.push('lastName is required');
      if (!effPhone) problems.push('phone is required');
      if (!effEmail) problems.push('email is required');
      if (!effAddress) problems.push('address is required');
      if (!effSex) problems.push('sex is required');
      if (!effMarital) problems.push('maritalStatus is required');
      if (!effBlood) problems.push('bloodGroup is required');
      if (!effectiveCampusId) problems.push('campusId is required');
      if (!effectiveProgrammeId) problems.push('programmeId is required');
      if (!effectiveEntryModeId) problems.push('entryModeId is required');
      if (!effectiveEntrySessionId) problems.push('entrySessionId is required');
      if (!effectiveStateId) problems.push('stateId is required');
      if (!effectiveLgaId) problems.push('lgaId is required');

      if (mode === 'submit') {
        if (!existing?.photoKey) problems.push('photo is required');
        if (effGuardians.length < 1) problems.push('at least one guardian is required');
      }

      if (entryRule && entrySession) {
        const isNew = isNewStudentEntry({
          currentSessionId: currentSession?.id,
          currentSessionStartYear: currentSession?.startYear,
          entrySessionId: entrySession.id,
          entrySessionStartYear: entrySession.startYear,
        });

        if (isNew) {
          if (mode === 'submit' || candidateLevel === null) {
            resolvedLevel = entryRule.startLevel;
          } else {
            const err = validateStudentLevelInRange(
              candidateLevel,
              entryRule.startLevel,
              entryRule.durationYears,
            );
            if (err) problems.push(err);
          }
        } else {
          if (candidateLevel === null) {
            problems.push('level is required for continuing students');
          } else {
            const err = validateStudentLevelInRange(
              candidateLevel,
              entryRule.startLevel,
              entryRule.durationYears,
            );
            if (err) problems.push(err);
          }
        }
      }
    } else if (candidateLevel !== null && entryRule) {
      const err = validateStudentLevelInRange(
        candidateLevel,
        entryRule.startLevel,
        entryRule.durationYears,
      );
      if (err) problems.push(err);
    }

    if (problems.length > 0) {
      throw new BadRequestException({
        message: 'Student validation failed',
        details: { problems },
      });
    }

    if (matricNumber !== undefined) data.matricNumber = matricNumber;
    if (jambRegNo !== undefined) data.jambRegNo = jambRegNo;
    if (firstName !== undefined) data.firstName = firstName;
    if (middleName !== undefined) data.middleName = middleName;
    if (lastName !== undefined) data.lastName = lastName;
    if (phone !== undefined) data.phone = phone;
    if (email !== undefined) data.email = email;
    if (address !== undefined) data.address = address;
    if (input.sex !== undefined) data.sex = input.sex;
    if (input.maritalStatus !== undefined) data.maritalStatus = input.maritalStatus;
    if (bloodGroup !== undefined) data.bloodGroup = bloodGroup;
    if (input.campusId !== undefined) data.campusId = input.campusId;
    if (input.programmeId !== undefined) data.programmeId = input.programmeId;
    if (input.entryModeId !== undefined) data.entryModeId = input.entryModeId;
    if (input.entrySessionId !== undefined) data.entrySessionId = input.entrySessionId;
    if (resolvedLevel !== undefined) data.level = resolvedLevel;
    if (input.deferredYears !== undefined) data.deferredYears = effectiveDeferredYears;
    if (input.stateId !== undefined) data.stateId = input.stateId;
    if (input.lgaId !== undefined) data.lgaId = input.lgaId;

    if (entryRule && entrySession && currentSession) {
      data.extraYears = computeExtraYears({
        currentSessionStartYear: currentSession.startYear,
        entrySessionStartYear: entrySession.startYear,
        durationYears: entryRule.durationYears,
        deferredYears: effectiveDeferredYears,
      });
    }

    return {
      data,
      guardians: normalizedGuardians,
    };
  }

  async validateStaff(
    input: StaffInputShape,
    existing: StaffWithDetails | null,
    mode: ValidationMode,
  ): Promise<ValidatedStaffMutation> {
    const problems: string[] = [];
    const data: Prisma.StaffUncheckedUpdateInput = {};

    const computerNumber =
      input.computerNumber !== undefined ? emptyToNull(input.computerNumber) : undefined;
    const firstName = input.firstName !== undefined ? emptyToNull(input.firstName) : undefined;
    const otherNames = input.otherNames !== undefined ? emptyToNull(input.otherNames) : undefined;
    const surname = input.surname !== undefined ? emptyToNull(input.surname) : undefined;
    const areaOfSpecialization =
      input.areaOfSpecialization !== undefined
        ? emptyToNull(input.areaOfSpecialization)
        : undefined;
    const email =
      input.email !== undefined
        ? input.email === null
          ? null
          : input.email.trim().toLowerCase()
        : undefined;

    let phone: string | null | undefined = undefined;
    if (input.phone !== undefined) {
      if (input.phone === null || input.phone.trim() === '') {
        phone = null;
      } else if (!isValidPhoneNumber(input.phone)) {
        problems.push('phone must be a valid phone number');
      } else {
        phone = normalizePhoneNumber(input.phone);
      }
    }

    let bloodGroup: BloodGroup | null | undefined = undefined;
    if (input.bloodGroup !== undefined) {
      if (input.bloodGroup === null) {
        bloodGroup = null;
      } else {
        const parsed = toBloodGroupEnum(input.bloodGroup);
        if (!parsed) {
          problems.push('bloodGroup is invalid');
        } else {
          bloodGroup = parsed;
        }
      }
    }

    if (computerNumber) {
      const conflict = await this.prisma.staff.findFirst({
        where: {
          computerNumber: { equals: computerNumber, mode: 'insensitive' },
          ...(existing ? { id: { not: existing.id } } : {}),
        },
        select: { id: true },
      });
      if (conflict) {
        throw new ConflictException('computerNumber is already registered to another staff member');
      }
    }

    const effectiveStaffType =
      input.staffType !== undefined ? input.staffType : (existing?.staffType ?? null);
    const effectiveCategoryId =
      input.categoryId !== undefined ? input.categoryId : (existing?.categoryId ?? null);
    const effectiveCampusId =
      input.campusId !== undefined ? input.campusId : (existing?.campusId ?? null);
    const effectiveOrgUnitId =
      input.orgUnitId !== undefined ? input.orgUnitId : (existing?.orgUnitId ?? null);
    const effectiveRankId = input.rankId !== undefined ? input.rankId : (existing?.rankId ?? null);
    const effectiveStateId =
      input.stateId !== undefined ? input.stateId : (existing?.stateId ?? null);
    const effectiveLgaId = input.lgaId !== undefined ? input.lgaId : (existing?.lgaId ?? null);

    if (input.categoryId) {
      const category = await this.prisma.staffCategory.findUnique({
        where: { id: input.categoryId },
        select: { id: true, isActive: true },
      });
      if (!category || !category.isActive) {
        problems.push('categoryId must reference an active staff category');
      }
    }

    if (input.campusId) {
      const campus = await this.prisma.campus.findUnique({
        where: { id: input.campusId },
        select: { id: true, isActive: true },
      });
      if (!campus || !campus.isActive) {
        problems.push('campusId must reference an active campus');
      }
    }

    if (input.facultyId) {
      const faculty = await this.prisma.orgUnit.findUnique({
        where: { id: input.facultyId },
        select: { id: true, type: true, isActive: true },
      });
      if (!faculty || faculty.type !== OrgUnitType.FACULTY || !faculty.isActive) {
        problems.push('facultyId must reference an active faculty');
      }
    }

    if (effectiveOrgUnitId) {
      const orgUnit = await this.prisma.orgUnit.findUnique({
        where: { id: effectiveOrgUnitId },
        select: { id: true, parentId: true, isActive: true },
      });
      if (!orgUnit || (input.orgUnitId && !orgUnit.isActive)) {
        problems.push('orgUnitId must reference an active faculty or department');
      } else if (
        input.facultyId &&
        orgUnit.id !== input.facultyId &&
        orgUnit.parentId !== input.facultyId
      ) {
        problems.push('orgUnitId does not belong to the specified facultyId');
      }
    }

    let rank: {
      id: string;
      track: StaffType;
      salaryStructure: string;
      gradeLevel: string;
      isActive: boolean;
    } | null = null;
    if (effectiveRankId) {
      rank = await this.prisma.rank.findUnique({
        where: { id: effectiveRankId },
        select: {
          id: true,
          track: true,
          salaryStructure: true,
          gradeLevel: true,
          isActive: true,
        },
      });
      if (!rank || (input.rankId && !rank.isActive)) {
        problems.push('rankId must reference an active rank');
      } else if (effectiveStaffType && rank.track !== effectiveStaffType) {
        problems.push('rankId track does not match staffType');
      }
    }

    if (input.stateId) {
      const state = await this.prisma.state.findUnique({
        where: { id: input.stateId },
        select: { id: true },
      });
      if (!state) {
        problems.push('stateId must reference a valid state');
      }
    }

    if (effectiveLgaId) {
      const lga = await this.prisma.lga.findUnique({
        where: { id: effectiveLgaId },
        select: { id: true, stateId: true },
      });
      if (!lga) {
        problems.push('lgaId must reference a valid LGA');
      } else if (effectiveStateId && lga.stateId !== effectiveStateId) {
        problems.push('lgaId does not belong to stateId');
      }
    }

    // Dates sanity
    const now = this.clock.now();
    const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

    const parseDateInput = (
      raw: string | null | undefined,
      field: string,
    ): Date | null | undefined => {
      if (raw === undefined) return undefined;
      if (raw === null) return null;
      const parsed = parseIsoDateOnly(raw);
      if (!parsed) {
        problems.push(`${field} must be a valid YYYY-MM-DD date`);
        return undefined;
      }
      return parsed;
    };

    const parsedDob = parseDateInput(input.dateOfBirth, 'dateOfBirth');
    const parsedFirstAppt = parseDateInput(input.firstAppointmentDate, 'firstAppointmentDate');
    const parsedConfirmation = parseDateInput(input.confirmationDate, 'confirmationDate');
    const parsedPresentRank = parseDateInput(input.presentRankDate, 'presentRankDate');

    const effectiveDob = parsedDob !== undefined ? parsedDob : (existing?.dateOfBirth ?? null);
    const effectiveFirstAppt =
      parsedFirstAppt !== undefined ? parsedFirstAppt : (existing?.firstAppointmentDate ?? null);
    const effectiveConfirmation =
      parsedConfirmation !== undefined ? parsedConfirmation : (existing?.confirmationDate ?? null);
    const effectivePresentRank =
      parsedPresentRank !== undefined ? parsedPresentRank : (existing?.presentRankDate ?? null);

    if (effectiveDob && effectiveDob.getTime() > todayUtc.getTime()) {
      problems.push('dateOfBirth cannot be in the future');
    }
    if (effectiveFirstAppt && effectiveFirstAppt.getTime() > todayUtc.getTime()) {
      problems.push('firstAppointmentDate cannot be in the future');
    }
    if (effectiveDob && effectiveFirstAppt) {
      const minAppt = Date.UTC(
        effectiveDob.getUTCFullYear() + 18,
        effectiveDob.getUTCMonth(),
        effectiveDob.getUTCDate(),
      );
      if (effectiveFirstAppt.getTime() < minAppt) {
        problems.push('firstAppointmentDate must be at least 18 years after dateOfBirth');
      }
    }
    if (effectiveConfirmation) {
      if (effectiveConfirmation.getTime() > todayUtc.getTime()) {
        problems.push('confirmationDate cannot be in the future');
      }
      if (effectiveFirstAppt && effectiveConfirmation.getTime() < effectiveFirstAppt.getTime()) {
        problems.push('confirmationDate cannot be before firstAppointmentDate');
      }
    }
    if (effectivePresentRank) {
      if (effectivePresentRank.getTime() > todayUtc.getTime()) {
        problems.push('presentRankDate cannot be in the future');
      }
      if (effectiveFirstAppt && effectivePresentRank.getTime() < effectiveFirstAppt.getTime()) {
        problems.push('presentRankDate cannot be before firstAppointmentDate');
      }
    }

    const salaryStructure =
      input.salaryStructure !== undefined
        ? emptyToNull(input.salaryStructure)
        : input.rankId && rank
          ? rank.salaryStructure
          : undefined;

    const gradeLevel =
      input.gradeLevel !== undefined
        ? emptyToNull(input.gradeLevel)
        : input.rankId && rank
          ? rank.gradeLevel
          : undefined;

    if (mode === 'submit' || mode === 'admin-create') {
      const effComp =
        computerNumber !== undefined ? computerNumber : (existing?.computerNumber ?? null);
      const effFirst = firstName !== undefined ? firstName : (existing?.firstName ?? null);
      const effSurname = surname !== undefined ? surname : (existing?.surname ?? null);
      const effPhone = phone !== undefined ? phone : (existing?.phone ?? null);
      const effEmail = email !== undefined ? email : (existing?.email ?? null);
      const effSex = input.sex !== undefined ? input.sex : (existing?.sex ?? null);
      const effBlood = bloodGroup !== undefined ? bloodGroup : (existing?.bloodGroup ?? null);
      const effSalary =
        salaryStructure !== undefined ? salaryStructure : (existing?.salaryStructure ?? null);
      const effGrade = gradeLevel !== undefined ? gradeLevel : (existing?.gradeLevel ?? null);
      const effSpec =
        areaOfSpecialization !== undefined
          ? areaOfSpecialization
          : (existing?.areaOfSpecialization ?? null);

      if (!effComp) problems.push('computerNumber is required');
      if (!effFirst) problems.push('firstName is required');
      if (!effSurname) problems.push('surname is required');
      if (!effPhone) problems.push('phone is required');
      if (!effEmail) problems.push('email is required');
      if (!effSex) problems.push('sex is required');
      if (!effBlood) problems.push('bloodGroup is required');
      if (!effectiveDob) problems.push('dateOfBirth is required');
      if (!effectiveStaffType) problems.push('staffType is required');
      if (!effectiveCategoryId) problems.push('categoryId is required');
      if (!effectiveCampusId) problems.push('campusId is required');
      if (!effectiveOrgUnitId) problems.push('orgUnitId is required');
      if (!effectiveRankId) problems.push('rankId is required');
      if (!effSalary) problems.push('salaryStructure is required');
      if (!effGrade) problems.push('gradeLevel is required');
      if (!effectiveFirstAppt) problems.push('firstAppointmentDate is required');
      if (!effectiveStateId) problems.push('stateId is required');
      if (!effectiveLgaId) problems.push('lgaId is required');

      if (
        (effectiveStaffType === StaffType.ACADEMIC || effectiveStaffType === StaffType.LIBRARY) &&
        !effSpec
      ) {
        problems.push('areaOfSpecialization is required for ACADEMIC and LIBRARY staff');
      }

      if (mode === 'submit' && !existing?.photoKey) {
        problems.push('photo is required');
      }
    }

    if (problems.length > 0) {
      throw new BadRequestException({
        message: 'Staff validation failed',
        details: { problems },
      });
    }

    if (computerNumber !== undefined) data.computerNumber = computerNumber;
    if (firstName !== undefined) data.firstName = firstName;
    if (otherNames !== undefined) data.otherNames = otherNames;
    if (surname !== undefined) data.surname = surname;
    if (phone !== undefined) data.phone = phone;
    if (email !== undefined) data.email = email;
    if (input.sex !== undefined) data.sex = input.sex;
    if (bloodGroup !== undefined) data.bloodGroup = bloodGroup;
    if (parsedDob !== undefined) data.dateOfBirth = parsedDob;
    if (input.staffType !== undefined) data.staffType = input.staffType;
    if (input.categoryId !== undefined) data.categoryId = input.categoryId;
    if (input.campusId !== undefined) data.campusId = input.campusId;
    if (input.orgUnitId !== undefined) data.orgUnitId = input.orgUnitId;
    if (input.rankId !== undefined) data.rankId = input.rankId;
    if (salaryStructure !== undefined) data.salaryStructure = salaryStructure;
    if (gradeLevel !== undefined) data.gradeLevel = gradeLevel;
    if (parsedFirstAppt !== undefined) data.firstAppointmentDate = parsedFirstAppt;
    if (parsedConfirmation !== undefined) data.confirmationDate = parsedConfirmation;
    if (parsedPresentRank !== undefined) data.presentRankDate = parsedPresentRank;
    if (areaOfSpecialization !== undefined) data.areaOfSpecialization = areaOfSpecialization;
    if (input.stateId !== undefined) data.stateId = input.stateId;
    if (input.lgaId !== undefined) data.lgaId = input.lgaId;

    return {
      data,
      qualifications: input.qualifications,
    };
  }
}
