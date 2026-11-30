import { Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { Prisma } from '../generated/prisma/client';
import { StorageService } from '../storage/storage.service';
import { fromBloodGroupEnum } from './blood-group.util';
import { StaffRecordViewDto, StudentRecordViewDto } from './dto/records-actions.dto';

export const STUDENT_DETAIL_INCLUDE = {
  guardians: { orderBy: { createdAt: 'asc' as const } },
  campus: { select: { id: true, name: true } },
  programme: {
    select: {
      id: true,
      name: true,
      department: {
        select: {
          id: true,
          name: true,
          parent: { select: { id: true, name: true } },
        },
      },
    },
  },
  entryMode: { select: { id: true, code: true, name: true } },
  entrySession: { select: { id: true, label: true, startYear: true } },
  state: { select: { id: true, name: true, code: true } },
  lga: { select: { id: true, name: true } },
} satisfies Prisma.StudentInclude;

export const STAFF_DETAIL_INCLUDE = {
  qualifications: { orderBy: [{ year: 'desc' as const }, { createdAt: 'asc' as const }] },
  campus: { select: { id: true, name: true } },
  category: { select: { id: true, name: true, code: true } },
  orgUnit: {
    select: {
      id: true,
      name: true,
      type: true,
      parent: { select: { id: true, name: true } },
    },
  },
  rank: {
    select: {
      id: true,
      name: true,
      track: true,
      salaryStructure: true,
      gradeLevel: true,
    },
  },
  state: { select: { id: true, name: true, code: true } },
  lga: { select: { id: true, name: true } },
} satisfies Prisma.StaffInclude;

export type StudentWithDetails = Prisma.StudentGetPayload<{
  include: typeof STUDENT_DETAIL_INCLUDE;
}>;
export type StaffWithDetails = Prisma.StaffGetPayload<{ include: typeof STAFF_DETAIL_INCLUDE }>;

function formatDateOnly(value: Date | null | undefined): string | null {
  if (!value) return null;
  return value.toISOString().slice(0, 10);
}

@Injectable()
export class RecordSerializerService {
  constructor(
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
  ) {}

  async serializeStudent(student: StudentWithDetails): Promise<StudentRecordViewDto> {
    const photoUrl = student.photoKey
      ? await this.storage.createPresignedGetUrl(
          student.photoKey,
          this.config.photoSignedUrlTtlSeconds,
        )
      : null;

    return {
      id: student.id,
      status: student.status,
      matricNumber: student.matricNumber,
      jambRegNo: student.jambRegNo,
      firstName: student.firstName,
      middleName: student.middleName,
      lastName: student.lastName,
      phone: student.phone,
      email: student.email,
      address: student.address,
      sex: student.sex,
      maritalStatus: student.maritalStatus,
      bloodGroup: fromBloodGroupEnum(student.bloodGroup),
      campusId: student.campusId,
      programmeId: student.programmeId,
      entryModeId: student.entryModeId,
      entrySessionId: student.entrySessionId,
      level: student.level,
      holdBack: student.holdBack,
      extraYears: student.extraYears,
      deferredYears: student.deferredYears,
      stateId: student.stateId,
      lgaId: student.lgaId,
      photoKey: student.photoKey,
      photoUrl,
      returnReason: student.returnReason,
      statusReason: student.statusReason,
      submittedAt: student.submittedAt,
      approvedAt: student.approvedAt,
      guardians: student.guardians.map((g) => ({
        id: g.id,
        title: g.title,
        name: g.name,
        phone: g.phone,
        address: g.address,
        relationship: g.relationship,
      })),
      campus: student.campus,
      programme: student.programme,
      entryMode: student.entryMode,
      entrySession: student.entrySession,
      state: student.state,
      lga: student.lga,
      createdAt: student.createdAt,
      updatedAt: student.updatedAt,
    };
  }

  async serializeStaff(staff: StaffWithDetails): Promise<StaffRecordViewDto> {
    const photoUrl = staff.photoKey
      ? await this.storage.createPresignedGetUrl(
          staff.photoKey,
          this.config.photoSignedUrlTtlSeconds,
        )
      : null;

    return {
      id: staff.id,
      status: staff.status,
      computerNumber: staff.computerNumber,
      firstName: staff.firstName,
      otherNames: staff.otherNames,
      surname: staff.surname,
      phone: staff.phone,
      email: staff.email,
      sex: staff.sex,
      bloodGroup: fromBloodGroupEnum(staff.bloodGroup),
      dateOfBirth: formatDateOnly(staff.dateOfBirth),
      staffType: staff.staffType,
      categoryId: staff.categoryId,
      campusId: staff.campusId,
      orgUnitId: staff.orgUnitId,
      rankId: staff.rankId,
      salaryStructure: staff.salaryStructure,
      gradeLevel: staff.gradeLevel,
      firstAppointmentDate: formatDateOnly(staff.firstAppointmentDate),
      confirmationDate: formatDateOnly(staff.confirmationDate),
      presentRankDate: formatDateOnly(staff.presentRankDate),
      areaOfSpecialization: staff.areaOfSpecialization,
      stateId: staff.stateId,
      lgaId: staff.lgaId,
      photoKey: staff.photoKey,
      photoUrl,
      returnReason: staff.returnReason,
      statusReason: staff.statusReason,
      submittedAt: staff.submittedAt,
      approvedAt: staff.approvedAt,
      qualifications: staff.qualifications.map((q) => ({
        id: q.id,
        degree: q.degree,
        field: q.field,
        institution: q.institution,
        year: q.year,
        rawText: q.rawText,
      })),
      campus: staff.campus,
      category: staff.category,
      orgUnit: staff.orgUnit,
      rank: staff.rank,
      state: staff.state,
      lga: staff.lga,
      createdAt: staff.createdAt,
      updatedAt: staff.updatedAt,
    };
  }
}
