import { Injectable } from '@nestjs/common';
import {
  Degree,
  GuardianRelationship,
  MaritalStatus,
  OrgUnitType,
  Role,
  Sex,
  StaffType,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BLOOD_GROUP_LABELS } from '../records/blood-group.util';
import { computeFinalLevel } from '../records/level.util';
import { CheckIdResponseDto, CheckIdType, SignupOptionsResponseDto } from './dto/signup.dto';

@Injectable()
export class SignupService {
  constructor(private readonly prisma: PrismaService) {}

  async getOptions(role: Role): Promise<SignupOptionsResponseDto> {
    const isStudent = role === Role.STUDENT;

    const [campuses, faculties, departments, states] = await Promise.all([
      this.prisma.campus.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, code: true },
      }),
      this.prisma.orgUnit.findMany({
        where: { type: OrgUnitType.FACULTY, isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, code: true, campusId: true },
      }),
      this.prisma.orgUnit.findMany({
        where: {
          type: OrgUnitType.DEPARTMENT,
          isActive: true,
          parent: { isActive: true },
        },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, code: true, parentId: true, campusId: true },
      }),
      this.prisma.state.findMany({
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          code: true,
          lgas: {
            orderBy: { name: 'asc' },
            select: { id: true, name: true },
          },
        },
      }),
    ]);

    const mappedDepartments = departments.map((dept) => ({
      id: dept.id,
      name: dept.name,
      code: dept.code,
      facultyId: dept.parentId,
      campusId: dept.campusId,
    }));

    if (isStudent) {
      const [programmes, entryModes, sessions] = await Promise.all([
        this.prisma.programme.findMany({
          where: {
            isActive: true,
            department: { isActive: true, parent: { isActive: true } },
          },
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            code: true,
            departmentId: true,
            entryRules: {
              where: {
                isActive: true,
                entryMode: { isActive: true },
              },
              orderBy: { entryMode: { name: 'asc' } },
              select: {
                entryModeId: true,
                startLevel: true,
                durationYears: true,
                entryMode: { select: { code: true, name: true } },
              },
            },
          },
        }),
        this.prisma.entryMode.findMany({
          where: { isActive: true },
          orderBy: { name: 'asc' },
          select: { id: true, code: true, name: true },
        }),
        this.prisma.academicSession.findMany({
          where: { isActive: true },
          orderBy: { startYear: 'desc' },
          select: { id: true, label: true, startYear: true, startDate: true, isCurrent: true },
        }),
      ]);

      return {
        type: 'STUDENT',
        campuses,
        faculties,
        departments: mappedDepartments,
        states,
        programmes: programmes.map((p) => ({
          id: p.id,
          name: p.name,
          code: p.code,
          departmentId: p.departmentId,
          entryRules: p.entryRules.map((rule) => ({
            entryModeId: rule.entryModeId,
            entryModeCode: rule.entryMode.code,
            entryModeName: rule.entryMode.name,
            startLevel: rule.startLevel,
            durationYears: rule.durationYears,
            finalLevel: computeFinalLevel(rule.startLevel, rule.durationYears),
          })),
        })),
        entryModes,
        sessions: sessions.map((s) => ({
          id: s.id,
          label: s.label,
          startYear: s.startYear,
          startDate: s.startDate.toISOString().slice(0, 10),
          isCurrent: s.isCurrent,
        })),
        enums: {
          sex: Object.values(Sex),
          maritalStatus: Object.values(MaritalStatus),
          bloodGroup: BLOOD_GROUP_LABELS,
          guardianRelationship: Object.values(GuardianRelationship),
        },
      };
    }

    const [ranks, staffCategories] = await Promise.all([
      this.prisma.rank.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          track: true,
          salaryStructure: true,
          gradeLevel: true,
        },
      }),
      this.prisma.staffCategory.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, code: true },
      }),
    ]);

    return {
      type: 'STAFF',
      campuses,
      faculties,
      departments: mappedDepartments,
      states,
      ranks,
      staffCategories,
      enums: {
        sex: Object.values(Sex),
        bloodGroup: BLOOD_GROUP_LABELS,
        staffType: Object.values(StaffType),
        degrees: Object.values(Degree),
      },
    };
  }

  async checkId(type: CheckIdType, rawValue: string): Promise<CheckIdResponseDto> {
    const value = rawValue.trim();

    if (type === 'matricNumber') {
      const student = await this.prisma.student.findFirst({
        where: { matricNumber: { equals: value, mode: 'insensitive' } },
        select: { importSource: true, user: { select: { id: true } } },
      });
      if (!student) return { status: 'FREE' };
      return student.importSource && !student.user ? { status: 'CLAIMABLE' } : { status: 'TAKEN' };
    }

    if (type === 'jambRegNo') {
      const student = await this.prisma.student.findFirst({
        where: { jambRegNo: { equals: value, mode: 'insensitive' } },
        select: { id: true },
      });
      return { status: student ? 'TAKEN' : 'FREE' };
    }

    const staff = await this.prisma.staff.findFirst({
      where: { computerNumber: { equals: value, mode: 'insensitive' } },
      select: { importSource: true, user: { select: { id: true } } },
    });
    if (!staff) return { status: 'FREE' };
    return staff.importSource && !staff.user ? { status: 'CLAIMABLE' } : { status: 'TAKEN' };
  }
}
