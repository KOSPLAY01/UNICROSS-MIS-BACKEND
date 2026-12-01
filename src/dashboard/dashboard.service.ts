import { Injectable } from '@nestjs/common';
import { CardStatus, RecordStatus, StaffType } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { CampusCountDto, DashboardSummaryDto, FacultyCountDto } from './dto/dashboard.dto';

function initRecordStatusMap(): Record<RecordStatus, number> {
  return {
    [RecordStatus.DRAFT]: 0,
    [RecordStatus.PENDING]: 0,
    [RecordStatus.APPROVED]: 0,
    [RecordStatus.RETURNED]: 0,
    [RecordStatus.INACTIVE]: 0,
  };
}

function initStaffTypeMap(): Record<StaffType, number> {
  return {
    [StaffType.ACADEMIC]: 0,
    [StaffType.LIBRARY]: 0,
    [StaffType.NON_TEACHING]: 0,
  };
}

function initCardStatusMap(): Record<CardStatus, number> {
  return {
    [CardStatus.ACTIVE]: 0,
    [CardStatus.REVOKED]: 0,
    [CardStatus.EXPIRED]: 0,
    [CardStatus.REPLACED]: 0,
  };
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
  ) {}

  async getSummary(): Promise<DashboardSummaryDto> {
    const { maxExtraYears } = await this.settingsService.getProgressionSettings();

    const [
      studentStatusRows,
      studentCampusRows,
      studentProgrammeRows,
      studentLevelRows,
      studentExtraYearsCount,
      studentExceedsMaxCount,
      staffStatusRows,
      staffTypeRows,
      staffCampusRows,
      cardStatusRows,
      campuses,
      programmes,
    ] = await Promise.all([
      this.prisma.student.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.student.groupBy({ by: ['campusId'], _count: { _all: true } }),
      this.prisma.student.groupBy({ by: ['programmeId'], _count: { _all: true } }),
      this.prisma.student.groupBy({
        by: ['level'],
        _count: { _all: true },
        orderBy: { level: 'asc' },
      }),
      this.prisma.student.count({ where: { extraYears: { gt: 0 } } }),
      this.prisma.student.count({ where: { extraYears: { gt: maxExtraYears } } }),
      this.prisma.staff.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.staff.groupBy({ by: ['staffType'], _count: { _all: true } }),
      this.prisma.staff.groupBy({ by: ['campusId'], _count: { _all: true } }),
      this.prisma.idCard.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.campus.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.programme.findMany({
        select: {
          id: true,
          department: {
            select: {
              id: true,
              name: true,
              parent: { select: { id: true, name: true } },
            },
          },
        },
      }),
    ]);

    const campusNameById = new Map(campuses.map((c) => [c.id, c.name]));

    const studentByStatus = initRecordStatusMap();
    let studentTotal = 0;
    for (const row of studentStatusRows) {
      studentByStatus[row.status] = row._count._all;
      studentTotal += row._count._all;
    }

    const staffByStatus = initRecordStatusMap();
    let staffTotal = 0;
    for (const row of staffStatusRows) {
      staffByStatus[row.status] = row._count._all;
      staffTotal += row._count._all;
    }

    const staffByType = initStaffTypeMap();
    for (const row of staffTypeRows) {
      if (row.staffType) {
        staffByType[row.staffType] = row._count._all;
      }
    }

    const cardByStatus = initCardStatusMap();
    let cardTotal = 0;
    for (const row of cardStatusRows) {
      cardByStatus[row.status] = row._count._all;
      cardTotal += row._count._all;
    }

    const studentByCampus = this.mapCampusRows(studentCampusRows, campusNameById);
    const staffByCampus = this.mapCampusRows(staffCampusRows, campusNameById);

    const programmeFacultyMap = new Map<string, { facultyId: string; facultyName: string }>();
    for (const prog of programmes) {
      const faculty = prog.department.parent ?? prog.department;
      programmeFacultyMap.set(prog.id, { facultyId: faculty.id, facultyName: faculty.name });
    }

    const facultyTotals = new Map<string, FacultyCountDto>();
    for (const row of studentProgrammeRows) {
      const fac = row.programmeId ? programmeFacultyMap.get(row.programmeId) : undefined;
      const key = fac?.facultyId ?? '__unassigned__';
      const existing = facultyTotals.get(key) ?? {
        facultyId: fac?.facultyId ?? null,
        facultyName: fac?.facultyName ?? 'Unassigned',
        count: 0,
      };
      existing.count += row._count._all;
      facultyTotals.set(key, existing);
    }
    const studentByFaculty = Array.from(facultyTotals.values()).sort((a, b) =>
      a.facultyName.localeCompare(b.facultyName),
    );

    const studentByLevel = studentLevelRows.map((row) => ({
      level: row.level,
      count: row._count._all,
    }));

    const studentPending = studentByStatus[RecordStatus.PENDING];
    const staffPending = staffByStatus[RecordStatus.PENDING];

    return {
      pendingApprovalsTotal: studentPending + staffPending,
      maxExtraYears,
      students: {
        total: studentTotal,
        byStatus: studentByStatus,
        pendingApprovals: studentPending,
        extraYearsCount: studentExtraYearsCount,
        exceedsMaxCount: studentExceedsMaxCount,
        byCampus: studentByCampus,
        byFaculty: studentByFaculty,
        byLevel: studentByLevel,
      },
      staff: {
        total: staffTotal,
        byStatus: staffByStatus,
        pendingApprovals: staffPending,
        byType: staffByType,
        byCampus: staffByCampus,
      },
      cards: {
        total: cardTotal,
        byStatus: cardByStatus,
      },
    };
  }

  private mapCampusRows(
    rows: Array<{ campusId: string | null; _count: { _all: number } }>,
    campusNameById: Map<string, string>,
  ): CampusCountDto[] {
    return rows
      .map((row) => ({
        campusId: row.campusId,
        campusName: row.campusId ? (campusNameById.get(row.campusId) ?? 'Unknown') : 'Unassigned',
        count: row._count._all,
      }))
      .sort((a, b) => a.campusName.localeCompare(b.campusName));
  }
}
