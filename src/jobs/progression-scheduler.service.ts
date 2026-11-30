import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ClockService } from '../common/clock/clock.service';
import { AppConfigService } from '../config/app-config.service';
import { ProgressionTrigger, RunStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface ProgressionCheckResult {
  ran: boolean;
  reason: 'executed_stub' | 'no_current_session' | 'start_date_not_reached' | 'already_ran';
  runId?: string;
  sessionId?: string;
}

@Injectable()
export class ProgressionSchedulerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ProgressionSchedulerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly config: AppConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.nodeEnv === 'test') {
      return;
    }
    try {
      await this.triggerNightlyProgression(ProgressionTrigger.SCHEDULE);
    } catch (err) {
      this.logger.warn(
        `Boot progression catch-up skipped: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    }
  }

  @Cron('0 0 2 * * *', { timeZone: 'Africa/Lagos' })
  async handleNightlyCron(): Promise<void> {
    await this.triggerNightlyProgression(ProgressionTrigger.SCHEDULE);
  }

  @Cron('0 0 * * * *', { timeZone: 'Africa/Lagos' })
  async handleHourlyCatchUp(): Promise<void> {
    await this.triggerNightlyProgression(ProgressionTrigger.SCHEDULE);
  }

  async triggerNightlyProgression(
    trigger: ProgressionTrigger = ProgressionTrigger.SCHEDULE,
  ): Promise<ProgressionCheckResult> {
    const currentSession = await this.prisma.academicSession.findFirst({
      where: { isCurrent: true },
    });

    if (!currentSession) {
      return { ran: false, reason: 'no_current_session' };
    }

    const todayIso = this.clock.todayLagosIso();
    const sessionStartIso = currentSession.startDate.toISOString().slice(0, 10);

    if (sessionStartIso > todayIso) {
      return {
        ran: false,
        reason: 'start_date_not_reached',
        sessionId: currentSession.id,
      };
    }

    const existing = await this.prisma.progressionRun.findUnique({
      where: { sessionId: currentSession.id },
    });
    if (existing) {
      return {
        ran: false,
        reason: 'already_ran',
        runId: existing.id,
        sessionId: currentSession.id,
      };
    }

    const now = this.clock.now();

    try {
      const run = await this.prisma.progressionRun.create({
        data: {
          sessionId: currentSession.id,
          status: RunStatus.COMPLETED,
          trigger,
          totalEligible: 0,
          promotedCount: 0,
          skippedCount: 0,
          skipped: {
            stub: true,
            note: 'Phase 1 progression stub executed',
            checkedDate: todayIso,
          },
          startedAt: now,
          finishedAt: now,
        },
      });

      this.logger.log(
        `Progression stub recorded run [runId=${run.id}, sessionId=${currentSession.id}]`,
      );

      return {
        ran: true,
        reason: 'executed_stub',
        runId: run.id,
        sessionId: currentSession.id,
      };
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        return {
          ran: false,
          reason: 'already_ran',
          sessionId: currentSession.id,
        };
      }
      throw err;
    }
  }
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}
