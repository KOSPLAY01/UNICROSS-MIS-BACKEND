import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ClockService } from '../common/clock/clock.service';
import {
  buildPaginatedResult,
  PaginatedResult,
  PaginationQueryDto,
} from '../common/pagination/pagination.dto';
import { JobType, LevelChangeSource, Prisma, RecordStatus } from '../generated/prisma/client';
import { JobQueue } from '../jobs/job-queue.interface';
import { PrismaService } from '../prisma/prisma.service';
import { buildStudentWhere } from '../records/export-filters.util';
import {
  computeExtraYears,
  computeFinalLevel,
  validateStudentLevelInRange,
} from '../records/level.util';
import { StudentRecordViewDto } from '../records/dto/records-actions.dto';
import {
  RecordSerializerService,
  STUDENT_DETAIL_INCLUDE,
} from '../records/record-serializer.service';
import { SettingsService } from '../settings/settings.service';
import {
  AdjustStudentLevelDto,
  BulkLevelActionDto,
  BulkLevelActionResponseDto,
  BulkLevelSampleItemDto,
  BulkLevelSkippedItemDto,
  LevelHistoryItemDto,
} from './dto/levels.dto';

const PREVIEW_CHUNK_SIZE = 500;

@Injectable()
export class LevelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly jobQueue: JobQueue,
    private readonly settingsService: SettingsService,
    private readonly serializer: RecordSerializerService,
  ) {}

  async adjustStudentLevel(
    studentId: string,
    dto: AdjustStudentLevelDto,
    adminId: string,
  ): Promise<StudentRecordViewDto> {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      include: { entrySession: true },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    if (!student.programmeId || !student.entryModeId) {
      throw new BadRequestException('Student has no programme or entryMode configured');
    }

    const rule = await this.prisma.programmeEntryRule.findUnique({
      where: {
        programmeId_entryModeId: {
          programmeId: student.programmeId,
          entryModeId: student.entryModeId,
        },
      },
    });
    if (!rule) {
      throw new BadRequestException('Student programme has no entry rule for this entryMode');
    }

    const fromLevel = student.level ?? rule.startLevel;
    let toLevel: number;
    if (dto.action === 'increment') {
      toLevel = fromLevel + 100;
    } else if (dto.action === 'decrement') {
      toLevel = fromLevel - 100;
    } else {
      toLevel = dto.level!;
    }

    const rangeErr = validateStudentLevelInRange(toLevel, rule.startLevel, rule.durationYears);
    if (rangeErr) {
      throw new BadRequestException(rangeErr);
    }

    const currentSession = await this.prisma.academicSession.findFirst({
      where: { isCurrent: true },
    });
    const extraYears =
      currentSession && student.entrySession
        ? computeExtraYears({
            currentSessionStartYear: currentSession.startYear,
            entrySessionStartYear: student.entrySession.startYear,
            durationYears: rule.durationYears,
            deferredYears: student.deferredYears,
          })
        : student.extraYears;

    const now = this.clock.now();
    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.student.update({
        where: { id: student.id },
        data: {
          level: toLevel,
          extraYears,
        },
        include: STUDENT_DETAIL_INCLUDE,
      });

      await tx.levelHistory.create({
        data: {
          studentId: student.id,
          fromLevel,
          toLevel,
          sessionId: currentSession?.id ?? null,
          source: LevelChangeSource.MANUAL,
          reason: dto.reason,
          changedById: adminId,
          changedAt: now,
        },
      });

      return saved;
    });

    return this.serializer.serializeStudent(updated);
  }

  async bulkLevelAction(
    dto: BulkLevelActionDto,
    adminId: string,
  ): Promise<BulkLevelActionResponseDto> {
    if (!dto.ids && !dto.filter) {
      throw new BadRequestException('Either ids or filter must be provided');
    }

    if (!dto.preview) {
      const job = await this.jobQueue.enqueue(
        JobType.LEVEL_BULK,
        {
          ids: dto.ids ?? null,
          filter: dto.filter ? { ...dto.filter } : null,
          action: dto.action,
          reason: dto.reason,
        },
        { createdById: adminId },
      );
      return {
        preview: false,
        action: dto.action,
        jobId: job.id,
        status: job.status,
        type: job.type,
      };
    }

    const maxExtraYears =
      dto.filter?.exceedsMax !== undefined
        ? (await this.settingsService.getProgressionSettings()).maxExtraYears
        : 2;

    const where: Prisma.StudentWhereInput = dto.ids
      ? { id: { in: dto.ids } }
      : buildStudentWhere(dto.filter ?? {}, maxExtraYears);

    const rules = await this.prisma.programmeEntryRule.findMany();
    const ruleMap = new Map(rules.map((r) => [`${r.programmeId}:${r.entryModeId}`, r]));

    let totalMatched = 0;
    let eligibleCount = 0;
    let skippedCount = 0;
    const skipReasons: Record<string, number> = {};
    const sample: BulkLevelSampleItemDto[] = [];
    const skipped: BulkLevelSkippedItemDto[] = [];

    let cursorId: string | undefined;
    while (true) {
      const chunk = await this.prisma.student.findMany({
        where,
        orderBy: { id: 'asc' },
        take: PREVIEW_CHUNK_SIZE,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        select: {
          id: true,
          matricNumber: true,
          status: true,
          programmeId: true,
          entryModeId: true,
          level: true,
        },
      });
      if (chunk.length === 0) break;

      for (const st of chunk) {
        totalMatched += 1;
        let skipReason: string | null = null;
        if (st.status !== RecordStatus.APPROVED) {
          skipReason = `Record status is ${st.status}`;
        } else if (!st.programmeId || !st.entryModeId) {
          skipReason = 'No programme or entryMode';
        } else {
          const rule = ruleMap.get(`${st.programmeId}:${st.entryModeId}`);
          if (!rule) {
            skipReason = 'No programme entry rule';
          } else {
            const fromLevel = st.level ?? rule.startLevel;
            const toLevel = dto.action === 'increment' ? fromLevel + 100 : fromLevel - 100;
            const finalLevel = computeFinalLevel(rule.startLevel, rule.durationYears);
            if (toLevel > finalLevel) {
              skipReason = 'Already at final level';
            } else if (toLevel < rule.startLevel) {
              skipReason = 'Already at start level';
            } else {
              eligibleCount += 1;
              if (sample.length < 20) {
                sample.push({
                  studentId: st.id,
                  matricNumber: st.matricNumber,
                  fromLevel,
                  toLevel,
                });
              }
            }
          }
        }

        if (skipReason) {
          skippedCount += 1;
          skipReasons[skipReason] = (skipReasons[skipReason] ?? 0) + 1;
          if (skipped.length < 100) {
            skipped.push({
              studentId: st.id,
              matricNumber: st.matricNumber,
              reason: skipReason,
            });
          }
        }
      }

      cursorId = chunk[chunk.length - 1].id;
      if (chunk.length < PREVIEW_CHUNK_SIZE) break;
    }

    return {
      preview: true,
      action: dto.action,
      totalMatched,
      eligibleCount,
      skippedCount,
      skipReasons,
      sample,
      skipped,
    };
  }

  async setHoldBack(studentId: string, holdBack: boolean): Promise<StudentRecordViewDto> {
    const existing = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Student not found');
    }

    const updated = await this.prisma.student.update({
      where: { id: studentId },
      data: { holdBack },
      include: STUDENT_DETAIL_INCLUDE,
    });
    return this.serializer.serializeStudent(updated);
  }

  async getLevelHistory(
    studentId: string,
    query: PaginationQueryDto,
  ): Promise<PaginatedResult<LevelHistoryItemDto>> {
    const existing = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Student not found');
    }

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.levelHistory.findMany({
        where: { studentId },
        orderBy: [{ changedAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
        include: {
          session: { select: { label: true } },
        },
      }),
      this.prisma.levelHistory.count({ where: { studentId } }),
    ]);

    const mapped: LevelHistoryItemDto[] = rows.map((r) => ({
      id: r.id,
      studentId: r.studentId,
      fromLevel: r.fromLevel,
      toLevel: r.toLevel,
      sessionId: r.sessionId,
      sessionLabel: r.session?.label ?? null,
      runId: r.runId,
      source: r.source,
      reason: r.reason,
      changedById: r.changedById,
      changedAt: r.changedAt,
    }));

    return buildPaginatedResult(mapped, total, query.page, query.limit);
  }
}
