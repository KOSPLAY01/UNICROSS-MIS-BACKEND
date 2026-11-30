import { Injectable } from '@nestjs/common';
import { ClockService } from '../common/clock/clock.service';
import { Job, JobType, LevelChangeSource, Prisma, RecordStatus } from '../generated/prisma/client';
import { JobChunkContext, JobChunkResult, JobHandler } from '../jobs/job-handler.interface';
import { PrismaService } from '../prisma/prisma.service';
import { StudentListQueryDto } from '../records/dto/records-actions.dto';
import { buildStudentWhere } from '../records/export-filters.util';
import { computeExtraYears, computeFinalLevel } from '../records/level.util';
import { SettingsService } from '../settings/settings.service';

const LEVEL_BULK_CHUNK_SIZE = 250;

interface LevelBulkPayload {
  ids?: string[] | null;
  filter?: Partial<StudentListQueryDto> | null;
  action: 'increment' | 'decrement';
  reason: string;
  skippedCount?: number;
}

@Injectable()
export class LevelBulkJobHandler implements JobHandler {
  readonly type = JobType.LEVEL_BULK;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly settingsService: SettingsService,
  ) {}

  async processChunk(job: Job, _context: JobChunkContext): Promise<JobChunkResult> {
    const payload = (job.payload ?? {}) as unknown as LevelBulkPayload;
    const maxExtraYears =
      payload.filter?.exceedsMax !== undefined
        ? (await this.settingsService.getProgressionSettings()).maxExtraYears
        : 2;

    const where: Prisma.StudentWhereInput = payload.ids
      ? { id: { in: payload.ids } }
      : buildStudentWhere(payload.filter ?? {}, maxExtraYears);

    const totalCount =
      job.totalCount > 0 ? job.totalCount : await this.prisma.student.count({ where });

    const chunk = await this.prisma.student.findMany({
      where,
      orderBy: { id: 'asc' },
      take: LEVEL_BULK_CHUNK_SIZE,
      ...(job.cursor ? { cursor: { id: job.cursor }, skip: 1 } : {}),
      select: {
        id: true,
        status: true,
        programmeId: true,
        entryModeId: true,
        entrySessionId: true,
        level: true,
        extraYears: true,
        deferredYears: true,
      },
    });

    if (chunk.length === 0) {
      return {
        done: true,
        totalCount,
        processedCount: job.processedCount,
      };
    }

    const [rules, sessions, currentSession] = await Promise.all([
      this.prisma.programmeEntryRule.findMany(),
      this.prisma.academicSession.findMany(),
      this.prisma.academicSession.findFirst({ where: { isCurrent: true } }),
    ]);

    const ruleMap = new Map(rules.map((r) => [`${r.programmeId}:${r.entryModeId}`, r]));
    const sessionYearMap = new Map(sessions.map((s) => [s.id, s.startYear]));
    const now = this.clock.now();

    const groups = new Map<string, { level: number; extraYears: number; ids: string[] }>();
    const historyRows: Prisma.LevelHistoryCreateManyInput[] = [];
    let chunkSkipped = 0;

    for (const st of chunk) {
      if (st.status !== RecordStatus.APPROVED || !st.programmeId || !st.entryModeId) {
        chunkSkipped += 1;
        continue;
      }
      const rule = ruleMap.get(`${st.programmeId}:${st.entryModeId}`);
      if (!rule) {
        chunkSkipped += 1;
        continue;
      }

      const fromLevel = st.level ?? rule.startLevel;
      const toLevel = payload.action === 'increment' ? fromLevel + 100 : fromLevel - 100;
      const finalLevel = computeFinalLevel(rule.startLevel, rule.durationYears);
      if (toLevel > finalLevel || toLevel < rule.startLevel) {
        chunkSkipped += 1;
        continue;
      }

      const entryYear = st.entrySessionId ? sessionYearMap.get(st.entrySessionId) : undefined;
      const extraYears =
        currentSession && entryYear !== undefined
          ? computeExtraYears({
              currentSessionStartYear: currentSession.startYear,
              entrySessionStartYear: entryYear,
              durationYears: rule.durationYears,
              deferredYears: st.deferredYears,
            })
          : st.extraYears;

      const gk = `${toLevel}:${extraYears}`;
      const existingGroup = groups.get(gk) ?? { level: toLevel, extraYears, ids: [] };
      existingGroup.ids.push(st.id);
      groups.set(gk, existingGroup);

      historyRows.push({
        studentId: st.id,
        fromLevel,
        toLevel,
        sessionId: currentSession?.id ?? null,
        source: LevelChangeSource.MANUAL,
        reason: payload.reason,
        changedById: job.createdById ?? null,
        changedAt: now,
      });
    }

    await this.prisma.$transaction(
      async (tx) => {
        for (const group of groups.values()) {
          await tx.student.updateMany({
            where: { id: { in: group.ids } },
            data: {
              level: group.level,
              extraYears: group.extraYears,
            },
          });
        }
        if (historyRows.length > 0) {
          await tx.levelHistory.createMany({ data: historyRows });
        }
      },
      { maxWait: 10000, timeout: 30000 },
    );

    const lastId = chunk[chunk.length - 1].id;
    const processedCount = job.processedCount + chunk.length;
    const skippedCount = (payload.skippedCount ?? 0) + chunkSkipped;
    const isLast = chunk.length < LEVEL_BULK_CHUNK_SIZE || processedCount >= totalCount;

    return {
      done: isLast,
      cursor: lastId,
      totalCount,
      processedCount,
      payloadPatch: { skippedCount },
    };
  }
}
