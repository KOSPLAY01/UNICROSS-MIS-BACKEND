import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClockService } from '../common/clock/clock.service';
import { buildPaginatedResult, PaginatedResult } from '../common/pagination/pagination.dto';
import {
  AcademicSession,
  LevelChangeSource,
  Prisma,
  ProgressionRun,
  ProgressionTrigger,
  RecordStatus,
  RunStatus,
} from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { computeExtraYears, computeFinalLevel } from '../records/level.util';
import { SettingsService } from '../settings/settings.service';
import {
  ProgressionPreviewResponseDto,
  ProgressionRunsQueryDto,
  ProgressionRunViewDto,
  ProgressionSampleItemDto,
  ProgressionSkippedItemDto,
  ProgressionUndoResponseDto,
} from './dto/progression.dto';

export const PROGRESSION_CHUNK_SIZE = 1000;
const MAX_SKIPPED_SAMPLE = 250;

interface ProgressionCheckpoint {
  cursor: string | null;
  byReason: Record<string, number>;
  skippedSample: Array<{ studentId: string; matricNumber: string | null; reason: string }>;
}

export interface ProgressionExecutionResult {
  ran: boolean;
  reason: 'executed' | 'no_current_session' | 'start_date_not_reached' | 'already_ran';
  runId?: string;
  sessionId?: string;
  run?: ProgressionRunViewDto;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'P2002'
  );
}

@Injectable()
export class ProgressionService {
  private readonly activeRunSessions = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly settingsService: SettingsService,
  ) {}

  async previewCurrentSession(): Promise<ProgressionPreviewResponseDto> {
    const currentSession = await this.prisma.academicSession.findFirst({
      where: { isCurrent: true },
    });
    if (!currentSession) {
      throw new NotFoundException('No current academic session configured');
    }

    const [existingRun, rules, sessions] = await Promise.all([
      this.prisma.progressionRun.findUnique({ where: { sessionId: currentSession.id } }),
      this.prisma.programmeEntryRule.findMany(),
      this.prisma.academicSession.findMany(),
    ]);

    const ruleMap = new Map(rules.map((r) => [`${r.programmeId}:${r.entryModeId}`, r]));
    const sessionYearMap = new Map(sessions.map((s) => [s.id, s.startYear]));

    let totalEvaluated = 0;
    let promotedCount = 0;
    let skippedCount = 0;
    const skipReasons: Record<string, number> = {};
    const samplePromoted: ProgressionSampleItemDto[] = [];
    const skippedSample: ProgressionSkippedItemDto[] = [];

    let cursorId: string | undefined;
    while (true) {
      const chunk = await this.prisma.student.findMany({
        orderBy: { id: 'asc' },
        take: PROGRESSION_CHUNK_SIZE,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        select: {
          id: true,
          matricNumber: true,
          status: true,
          holdBack: true,
          programmeId: true,
          entryModeId: true,
          entrySessionId: true,
          level: true,
          extraYears: true,
          deferredYears: true,
        },
      });
      if (chunk.length === 0) break;

      for (const st of chunk) {
        totalEvaluated += 1;
        const rule =
          st.programmeId && st.entryModeId
            ? ruleMap.get(`${st.programmeId}:${st.entryModeId}`)
            : undefined;
        const entryStartYear = st.entrySessionId
          ? sessionYearMap.get(st.entrySessionId)
          : undefined;
        const extraYears =
          rule && entryStartYear !== undefined
            ? computeExtraYears({
                currentSessionStartYear: currentSession.startYear,
                entrySessionStartYear: entryStartYear,
                durationYears: rule.durationYears,
                deferredYears: st.deferredYears,
              })
            : st.extraYears;

        let skipReason: string | null = null;
        if (st.status !== RecordStatus.APPROVED) {
          skipReason = 'NOT_ACTIVE';
        } else if (!rule) {
          skipReason = 'NO_RULE';
        } else if (entryStartYear === undefined) {
          skipReason = 'NO_ENTRY_SESSION';
        } else if (st.holdBack) {
          skipReason = 'HELD_BACK';
        } else {
          const fromLevel = st.level ?? rule.startLevel;
          const finalLevel = computeFinalLevel(rule.startLevel, rule.durationYears);
          if (fromLevel >= finalLevel) {
            skipReason = 'FINAL_LEVEL';
          } else {
            promotedCount += 1;
            if (samplePromoted.length < 25) {
              samplePromoted.push({
                studentId: st.id,
                matricNumber: st.matricNumber,
                fromLevel,
                toLevel: fromLevel + 100,
                extraYears,
              });
            }
          }
        }

        if (skipReason) {
          skippedCount += 1;
          skipReasons[skipReason] = (skipReasons[skipReason] ?? 0) + 1;
          if (skippedSample.length < 100) {
            skippedSample.push({
              studentId: st.id,
              matricNumber: st.matricNumber,
              reason: skipReason,
            });
          }
        }
      }

      cursorId = chunk[chunk.length - 1].id;
      if (chunk.length < PROGRESSION_CHUNK_SIZE) break;
    }

    const startIso = currentSession.startDate.toISOString().slice(0, 10);
    return {
      sessionId: currentSession.id,
      sessionLabel: currentSession.label,
      startDate: startIso,
      startDateReached: startIso <= this.clock.todayLagosIso(),
      alreadyRan: Boolean(existingRun),
      existingRunId: existingRun?.id ?? null,
      totalEvaluated,
      promotedCount,
      skippedCount,
      skipReasons,
      samplePromoted,
      skippedSample,
    };
  }

  async listRuns(query: ProgressionRunsQueryDto): Promise<PaginatedResult<ProgressionRunViewDto>> {
    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.progressionRun.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
        include: { session: { select: { label: true } } },
      }),
      this.prisma.progressionRun.count(),
    ]);

    return buildPaginatedResult(
      rows.map((r) => this.toRunViewDto(r)),
      total,
      query.page,
      query.limit,
    );
  }

  async runCurrentSession(options: {
    trigger: ProgressionTrigger;
    triggeredById?: string | null;
    fromScheduler?: boolean;
    maxChunks?: number;
  }): Promise<ProgressionExecutionResult> {
    const currentSession = await this.prisma.academicSession.findFirst({
      where: { isCurrent: true },
    });

    if (!currentSession) {
      if (options.fromScheduler) {
        return { ran: false, reason: 'no_current_session' };
      }
      throw new NotFoundException('No current academic session configured');
    }

    const todayIso = this.clock.todayLagosIso();
    const sessionStartIso = currentSession.startDate.toISOString().slice(0, 10);
    if (options.fromScheduler && sessionStartIso > todayIso) {
      return {
        ran: false,
        reason: 'start_date_not_reached',
        sessionId: currentSession.id,
      };
    }

    if (this.activeRunSessions.has(currentSession.id)) {
      const existingActive = await this.prisma.progressionRun.findUnique({
        where: { sessionId: currentSession.id },
      });
      if (options.fromScheduler) {
        return {
          ran: false,
          reason: 'already_ran',
          runId: existingActive?.id,
          sessionId: currentSession.id,
        };
      }
      throw new ConflictException('Progression run is already in progress for the current session');
    }

    this.activeRunSessions.add(currentSession.id);
    try {
      let run = await this.prisma.progressionRun.findUnique({
        where: { sessionId: currentSession.id },
      });

      if (run) {
        if (run.status === RunStatus.COMPLETED || run.status === RunStatus.UNDONE) {
          if (options.fromScheduler) {
            return {
              ran: false,
              reason: 'already_ran',
              runId: run.id,
              sessionId: currentSession.id,
            };
          }
          throw new ConflictException(
            'A progression run already exists for the current academic session',
          );
        }
        if (run.status === RunStatus.FAILED) {
          run = await this.prisma.progressionRun.update({
            where: { id: run.id },
            data: { status: RunStatus.RUNNING },
          });
        }
      } else {
        const now = this.clock.now();
        const initialCheckpoint: ProgressionCheckpoint = {
          cursor: null,
          byReason: {},
          skippedSample: [],
        };
        try {
          run = await this.prisma.progressionRun.create({
            data: {
              sessionId: currentSession.id,
              status: RunStatus.RUNNING,
              trigger: options.trigger,
              triggeredById: options.triggeredById ?? null,
              startedAt: now,
              skipped: initialCheckpoint as unknown as Prisma.InputJsonObject,
            },
          });
        } catch (err) {
          if (isUniqueConstraintError(err)) {
            const raced = await this.prisma.progressionRun.findUnique({
              where: { sessionId: currentSession.id },
            });
            if (options.fromScheduler) {
              return {
                ran: false,
                reason: 'already_ran',
                runId: raced?.id,
                sessionId: currentSession.id,
              };
            }
            throw new ConflictException(
              'A progression run already exists for the current academic session',
            );
          }
          throw err;
        }
      }

      const completedRun = await this.executeRunChunks(
        run,
        currentSession,
        options.triggeredById ?? null,
        options.maxChunks,
      );

      return {
        ran: true,
        reason: 'executed',
        runId: completedRun.id,
        sessionId: currentSession.id,
        run: this.toRunViewDto({ ...completedRun, session: { label: currentSession.label } }),
      };
    } finally {
      this.activeRunSessions.delete(currentSession.id);
    }
  }

  async undoRun(runId: string, adminId: string): Promise<ProgressionUndoResponseDto> {
    const run = await this.prisma.progressionRun.findUnique({
      where: { id: runId },
      include: { session: true },
    });
    if (!run) {
      throw new NotFoundException('Progression run not found');
    }
    if (run.status === RunStatus.UNDONE) {
      throw new ConflictException('Progression run has already been undone');
    }
    if (run.status !== RunStatus.COMPLETED) {
      throw new ConflictException('Only completed progression runs can be undone');
    }

    const { undoWindowDays } = await this.settingsService.getProgressionSettings();
    const referenceTime = (run.finishedAt ?? run.startedAt).getTime();
    const now = this.clock.now();
    if (now.getTime() - referenceTime > undoWindowDays * 86_400_000) {
      throw new BadRequestException(
        `Undo window of ${undoWindowDays} day(s) has expired for this progression run`,
      );
    }

    const [priorSession, rules, sessions] = await Promise.all([
      this.prisma.academicSession.findFirst({
        where: { startYear: { lt: run.session.startYear } },
        orderBy: { startYear: 'desc' },
      }),
      this.prisma.programmeEntryRule.findMany(),
      this.prisma.academicSession.findMany(),
    ]);
    const ruleMap = new Map(rules.map((r) => [`${r.programmeId}:${r.entryModeId}`, r]));
    const sessionYearMap = new Map(sessions.map((s) => [s.id, s.startYear]));

    let revertedCount = 0;
    let skippedNotLatestCount = 0;
    let cursorId: string | undefined;

    while (true) {
      const historyChunk = await this.prisma.levelHistory.findMany({
        where: { runId: run.id },
        orderBy: { id: 'asc' },
        take: PROGRESSION_CHUNK_SIZE,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        select: { id: true, studentId: true, fromLevel: true, toLevel: true },
      });
      if (historyChunk.length === 0) break;

      const studentIds = historyChunk.map((h) => h.studentId);
      const latestPerStudent = await this.prisma.levelHistory.findMany({
        where: { studentId: { in: studentIds } },
        orderBy: [{ changedAt: 'desc' }, { id: 'desc' }],
        distinct: ['studentId'],
        select: { studentId: true, runId: true },
      });
      const latestMap = new Map(latestPerStudent.map((l) => [l.studentId, l.runId]));

      const eligibleToRevert = historyChunk.filter((h) => {
        if (latestMap.get(h.studentId) !== run.id) {
          skippedNotLatestCount += 1;
          return false;
        }
        return true;
      });

      if (eligibleToRevert.length > 0) {
        const revertIds = eligibleToRevert.map((h) => h.studentId);
        const students = await this.prisma.student.findMany({
          where: { id: { in: revertIds } },
          select: {
            id: true,
            programmeId: true,
            entryModeId: true,
            entrySessionId: true,
            deferredYears: true,
            extraYears: true,
          },
        });
        const studentMap = new Map(students.map((s) => [s.id, s]));

        await this.prisma.$transaction(
          async (tx) => {
            const updateGroups = new Map<
              string,
              { level: number; extraYears: number; ids: string[] }
            >();
            const undoHistories: Prisma.LevelHistoryCreateManyInput[] = [];

            for (const item of eligibleToRevert) {
              const st = studentMap.get(item.studentId);
              if (!st) continue;
              const rule =
                st.programmeId && st.entryModeId
                  ? ruleMap.get(`${st.programmeId}:${st.entryModeId}`)
                  : undefined;
              const entryYear = st.entrySessionId
                ? sessionYearMap.get(st.entrySessionId)
                : undefined;
              const newExtraYears =
                priorSession && rule && entryYear !== undefined
                  ? computeExtraYears({
                      currentSessionStartYear: priorSession.startYear,
                      entrySessionStartYear: entryYear,
                      durationYears: rule.durationYears,
                      deferredYears: st.deferredYears,
                    })
                  : Math.max(0, st.extraYears - 1);

              const gk = `${item.fromLevel}:${newExtraYears}`;
              const group = updateGroups.get(gk) ?? {
                level: item.fromLevel,
                extraYears: newExtraYears,
                ids: [],
              };
              group.ids.push(item.studentId);
              updateGroups.set(gk, group);

              undoHistories.push({
                studentId: item.studentId,
                fromLevel: item.toLevel,
                toLevel: item.fromLevel,
                sessionId: run.sessionId,
                runId: null,
                source: LevelChangeSource.UNDO,
                reason: `Undo progression run (${run.session.label})`,
                changedById: adminId,
                changedAt: now,
              });
            }

            for (const group of updateGroups.values()) {
              await tx.student.updateMany({
                where: { id: { in: group.ids } },
                data: {
                  level: group.level,
                  extraYears: group.extraYears,
                },
              });
            }
            if (undoHistories.length > 0) {
              await tx.levelHistory.createMany({ data: undoHistories });
              revertedCount += undoHistories.length;
            }
          },
          { maxWait: 10000, timeout: 60000 },
        );
      }

      cursorId = historyChunk[historyChunk.length - 1].id;
      if (historyChunk.length < PROGRESSION_CHUNK_SIZE) break;
    }

    await this.prisma.progressionRun.update({
      where: { id: run.id },
      data: {
        status: RunStatus.UNDONE,
        undoneAt: now,
        undoneById: adminId,
      },
    });

    return {
      runId: run.id,
      status: RunStatus.UNDONE,
      revertedCount,
      skippedNotLatestCount,
      undoneAt: now,
    };
  }

  private async executeRunChunks(
    initialRun: ProgressionRun,
    currentSession: AcademicSession,
    actorId: string | null,
    maxChunks?: number,
  ): Promise<ProgressionRun> {
    const [rules, sessions] = await Promise.all([
      this.prisma.programmeEntryRule.findMany(),
      this.prisma.academicSession.findMany(),
    ]);
    const ruleMap = new Map(rules.map((r) => [`${r.programmeId}:${r.entryModeId}`, r]));
    const sessionYearMap = new Map(sessions.map((s) => [s.id, s.startYear]));

    let run = initialRun;
    const rawSkipped = (run.skipped ?? {}) as Partial<ProgressionCheckpoint>;
    const checkpoint: ProgressionCheckpoint = {
      cursor: typeof rawSkipped.cursor === 'string' ? rawSkipped.cursor : null,
      byReason:
        rawSkipped.byReason && typeof rawSkipped.byReason === 'object'
          ? { ...rawSkipped.byReason }
          : {},
      skippedSample: Array.isArray(rawSkipped.skippedSample) ? [...rawSkipped.skippedSample] : [],
    };

    let chunksExecuted = 0;
    let reachedEnd = false;

    while (true) {
      if (maxChunks !== undefined && chunksExecuted >= maxChunks) {
        break;
      }

      const now = this.clock.now();
      const chunkResult = await this.prisma.$transaction(
        async (tx) => {
          const chunk = await tx.student.findMany({
            orderBy: { id: 'asc' },
            take: PROGRESSION_CHUNK_SIZE,
            ...(checkpoint.cursor ? { cursor: { id: checkpoint.cursor }, skip: 1 } : {}),
            select: {
              id: true,
              matricNumber: true,
              status: true,
              holdBack: true,
              programmeId: true,
              entryModeId: true,
              entrySessionId: true,
              level: true,
              extraYears: true,
              deferredYears: true,
            },
          });

          if (chunk.length === 0) {
            return { empty: true, isLast: true, nextCursor: checkpoint.cursor };
          }

          const existingInRun = await tx.levelHistory.findMany({
            where: {
              runId: run.id,
              studentId: { in: chunk.map((s) => s.id) },
            },
            select: { studentId: true },
          });
          const alreadyDoneIds = new Set(existingInRun.map((h) => h.studentId));

          const updateGroups = new Map<
            string,
            { level?: number; extraYears?: number; holdBack?: boolean; ids: string[] }
          >();
          const historyRows: Prisma.LevelHistoryCreateManyInput[] = [];
          let chunkPromoted = 0;
          let chunkSkipped = 0;
          let chunkEligible = 0;

          const enqueueUpdate = (
            id: string,
            patch: { level?: number; extraYears?: number; holdBack?: boolean },
          ) => {
            const key = JSON.stringify([
              patch.level ?? null,
              patch.extraYears ?? null,
              patch.holdBack ?? null,
            ]);
            const grp = updateGroups.get(key) ?? { ...patch, ids: [] };
            grp.ids.push(id);
            updateGroups.set(key, grp);
          };

          for (const st of chunk) {
            const rule =
              st.programmeId && st.entryModeId
                ? ruleMap.get(`${st.programmeId}:${st.entryModeId}`)
                : undefined;
            const entryStartYear = st.entrySessionId
              ? sessionYearMap.get(st.entrySessionId)
              : undefined;
            const newExtraYears =
              rule && entryStartYear !== undefined
                ? computeExtraYears({
                    currentSessionStartYear: currentSession.startYear,
                    entrySessionStartYear: entryStartYear,
                    durationYears: rule.durationYears,
                    deferredYears: st.deferredYears,
                  })
                : st.extraYears;

            let skipReason: string | null = null;
            if (st.status !== RecordStatus.APPROVED) {
              skipReason = 'NOT_ACTIVE';
            } else if (!rule) {
              skipReason = 'NO_RULE';
            } else if (entryStartYear === undefined) {
              skipReason = 'NO_ENTRY_SESSION';
            } else if (st.holdBack) {
              skipReason = 'HELD_BACK';
              // Clear holdBack flag & recompute extraYears
              enqueueUpdate(st.id, {
                holdBack: false,
                ...(newExtraYears !== st.extraYears ? { extraYears: newExtraYears } : {}),
              });
            } else {
              const fromLevel = st.level ?? rule.startLevel;
              const finalLevel = computeFinalLevel(rule.startLevel, rule.durationYears);
              if (fromLevel >= finalLevel) {
                skipReason = 'FINAL_LEVEL';
                if (newExtraYears !== st.extraYears) {
                  enqueueUpdate(st.id, { extraYears: newExtraYears });
                }
              } else if (!alreadyDoneIds.has(st.id)) {
                chunkEligible += 1;
                chunkPromoted += 1;
                const toLevel = fromLevel + 100;
                enqueueUpdate(st.id, { level: toLevel, extraYears: newExtraYears });
                historyRows.push({
                  studentId: st.id,
                  fromLevel,
                  toLevel,
                  sessionId: currentSession.id,
                  runId: run.id,
                  source: LevelChangeSource.AUTO,
                  reason: `Yearly progression (${currentSession.label})`,
                  changedById: actorId,
                  changedAt: now,
                });
              }
            }

            if (skipReason) {
              chunkSkipped += 1;
              checkpoint.byReason[skipReason] = (checkpoint.byReason[skipReason] ?? 0) + 1;
              if (checkpoint.skippedSample.length < MAX_SKIPPED_SAMPLE) {
                checkpoint.skippedSample.push({
                  studentId: st.id,
                  matricNumber: st.matricNumber,
                  reason: skipReason,
                });
              }
            }
          }

          for (const grp of updateGroups.values()) {
            const data: Prisma.StudentUpdateManyMutationInput = {};
            if (grp.level !== undefined) data.level = grp.level;
            if (grp.extraYears !== undefined) data.extraYears = grp.extraYears;
            if (grp.holdBack !== undefined) data.holdBack = grp.holdBack;
            await tx.student.updateMany({
              where: { id: { in: grp.ids } },
              data,
            });
          }

          if (historyRows.length > 0) {
            await tx.levelHistory.createMany({ data: historyRows });
          }

          const nextCursor = chunk[chunk.length - 1].id;
          checkpoint.cursor = nextCursor;
          const isLast = chunk.length < PROGRESSION_CHUNK_SIZE;

          run = await tx.progressionRun.update({
            where: { id: run.id },
            data: {
              totalEligible: run.totalEligible + chunkEligible,
              promotedCount: run.promotedCount + chunkPromoted,
              skippedCount: run.skippedCount + chunkSkipped,
              skipped: checkpoint as unknown as Prisma.InputJsonObject,
              ...(isLast ? { status: RunStatus.COMPLETED, finishedAt: now } : {}),
            },
          });

          return { empty: false, isLast, nextCursor };
        },
        { maxWait: 10000, timeout: 60000 },
      );

      chunksExecuted += 1;
      if (chunkResult.isLast) {
        reachedEnd = true;
        break;
      }
    }

    if (reachedEnd && run.status !== RunStatus.COMPLETED) {
      run = await this.prisma.progressionRun.update({
        where: { id: run.id },
        data: { status: RunStatus.COMPLETED, finishedAt: this.clock.now() },
      });
    }

    return run;
  }

  private toRunViewDto(
    row: ProgressionRun & { session: { label: string } },
  ): ProgressionRunViewDto {
    return {
      id: row.id,
      sessionId: row.sessionId,
      sessionLabel: row.session.label,
      status: row.status,
      trigger: row.trigger,
      totalEligible: row.totalEligible,
      promotedCount: row.promotedCount,
      skippedCount: row.skippedCount,
      skipped: (row.skipped as Record<string, unknown> | null) ?? null,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      undoneAt: row.undoneAt,
      triggeredById: row.triggeredById,
      undoneById: row.undoneById,
      createdAt: row.createdAt,
    };
  }
}
