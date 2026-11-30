import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { ClockService } from '../common/clock/clock.service';
import { AppConfigService } from '../config/app-config.service';
import { Job, JobStatus, JobType, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { JobHandler } from './job-handler.interface';
import { JobWakeService } from './job-wake.service';

export const JOB_HANDLERS = Symbol('JOB_HANDLERS');
export const JOB_WORKER_AUTOSTART = Symbol('JOB_WORKER_AUTOSTART');

@Injectable()
export class JobWorker
  implements OnApplicationBootstrap, BeforeApplicationShutdown, OnModuleDestroy
{
  private readonly logger = new Logger(JobWorker.name);
  private readonly handlerMap = new Map<JobType, JobHandler>();
  private pollTimer: NodeJS.Timeout | null = null;
  private unsubscribeWake: (() => void) | null = null;
  private activeCycle: Promise<void> | null = null;
  private isProcessing = false;
  private shuttingDown = false;
  private currentJobId: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly clock: ClockService,
    private readonly wakeService: JobWakeService,
    @Inject(JOB_HANDLERS) handlers: JobHandler[],
    @Optional() @Inject(JOB_WORKER_AUTOSTART) private readonly autoStart: boolean = true,
  ) {
    for (const handler of handlers) {
      this.handlerMap.set(handler.type, handler);
    }
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.autoStart) return;
    this.shuttingDown = false;

    await this.reclaimStaleLocks();

    this.unsubscribeWake = this.wakeService.subscribe(() => {
      this.wake();
    });

    this.pollTimer = setInterval(() => {
      this.wake();
    }, this.config.jobPollIntervalMs);
    this.pollTimer.unref();

    this.wake();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.shutdown();
  }

  async onModuleDestroy(): Promise<void> {
    await this.shutdown();
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) {
      if (this.activeCycle) {
        await this.activeCycle;
      }
      return;
    }

    this.shuttingDown = true;

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    if (this.unsubscribeWake) {
      this.unsubscribeWake();
      this.unsubscribeWake = null;
    }

    if (this.activeCycle) {
      await this.activeCycle;
    }

    if (this.currentJobId) {
      await this.releaseLockIfRunning(this.currentJobId);
      this.currentJobId = null;
    }
  }

  wake(): void {
    if (this.shuttingDown || this.isProcessing) {
      return;
    }
    this.activeCycle = this.drainQueue().finally(() => {
      this.activeCycle = null;
    });
  }

  async reclaimStaleLocks(): Promise<number> {
    const now = this.clock.now();
    const staleBefore = new Date(now.getTime() - this.config.jobStaleLockMs);

    const exhausted = await this.prisma.job.updateMany({
      where: {
        status: JobStatus.RUNNING,
        lockedAt: { lt: staleBefore },
        attempts: { gte: this.config.jobMaxAttempts },
      },
      data: {
        status: JobStatus.FAILED,
        lockedAt: null,
        error: 'Job exceeded maximum attempts before completion',
      },
    });

    const reclaimed = await this.prisma.job.updateMany({
      where: {
        status: JobStatus.RUNNING,
        lockedAt: { lt: staleBefore },
        attempts: { lt: this.config.jobMaxAttempts },
      },
      data: {
        status: JobStatus.PENDING,
        lockedAt: null,
      },
    });

    const total = exhausted.count + reclaimed.count;
    if (total > 0) {
      this.logger.log(
        `Reclaimed stale job locks [requeued=${reclaimed.count}, failed=${exhausted.count}]`,
      );
    }
    return total;
  }

  async claimNextJob(): Promise<Job | null> {
    if (this.shuttingDown) {
      return null;
    }

    const now = this.clock.now();
    const staleBefore = new Date(now.getTime() - this.config.jobStaleLockMs);
    const maxAttempts = this.config.jobMaxAttempts;

    return this.prisma.$transaction(
      async (tx) => {
        const candidates = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Job"
        WHERE "attempts" < ${maxAttempts}
          AND (
            "status" = 'PENDING'::"JobStatus"
            OR (
              "status" = 'RUNNING'::"JobStatus"
              AND "lockedAt" IS NOT NULL
              AND "lockedAt" < ${staleBefore}
            )
          )
        ORDER BY "createdAt" ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      `;

        if (candidates.length === 0) {
          return null;
        }

        return tx.job.update({
          where: { id: candidates[0].id },
          data: {
            status: JobStatus.RUNNING,
            lockedAt: now,
            attempts: { increment: 1 },
          },
        });
      },
      { maxWait: 10000, timeout: 10000 },
    );
  }

  async processOneJob(): Promise<boolean> {
    if (this.shuttingDown) {
      return false;
    }

    const claimed = await this.claimNextJob();
    if (!claimed) {
      return false;
    }

    this.currentJobId = claimed.id;
    let current = claimed;

    try {
      const handler = this.handlerMap.get(current.type);
      if (!handler) {
        await this.prisma.job.update({
          where: { id: current.id },
          data: {
            status: JobStatus.FAILED,
            lockedAt: null,
            error: `No handler registered for job type ${current.type}`,
          },
        });
        return true;
      }

      while (!this.shuttingDown) {
        const deadlineMs = Date.now() + this.config.jobChunkMs;
        const result = await handler.processChunk(current, {
          shouldStop: () => this.shuttingDown || Date.now() >= deadlineMs,
          deadlineMs,
        });

        const mergedPayload = result.payloadPatch
          ? ({
              ...((current.payload as Record<string, unknown>) ?? {}),
              ...result.payloadPatch,
            } as Prisma.InputJsonValue)
          : undefined;

        if (result.done) {
          await this.prisma.job.update({
            where: { id: current.id },
            data: {
              status: JobStatus.DONE,
              lockedAt: null,
              cursor: result.cursor !== undefined ? result.cursor : current.cursor,
              totalCount: result.totalCount ?? current.totalCount,
              processedCount: result.processedCount ?? current.processedCount,
              failedCount: result.failedCount ?? current.failedCount,
              resultFileKey:
                result.resultFileKey !== undefined ? result.resultFileKey : current.resultFileKey,
              error: null,
              ...(mergedPayload ? { payload: mergedPayload } : {}),
            },
          });
          return true;
        }

        current = await this.prisma.job.update({
          where: { id: current.id },
          data: {
            lockedAt: this.shuttingDown ? null : this.clock.now(),
            status: this.shuttingDown ? JobStatus.PENDING : JobStatus.RUNNING,
            cursor: result.cursor !== undefined ? result.cursor : current.cursor,
            totalCount: result.totalCount ?? current.totalCount,
            processedCount: result.processedCount ?? current.processedCount,
            failedCount: result.failedCount ?? current.failedCount,
            ...(mergedPayload ? { payload: mergedPayload } : {}),
          },
        });
      }

      await this.releaseLockIfRunning(current.id);
      return true;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Job execution error';
      const exhausted = current.attempts >= this.config.jobMaxAttempts;

      await this.prisma.job.update({
        where: { id: current.id },
        data: {
          status: exhausted ? JobStatus.FAILED : JobStatus.PENDING,
          lockedAt: null,
          error: errorMessage,
        },
      });

      this.logger.warn(
        `Job chunk error [jobId=${current.id}, attempts=${current.attempts}, status=${
          exhausted ? 'FAILED' : 'PENDING'
        }]: ${errorMessage}`,
      );
      return true;
    } finally {
      this.currentJobId = null;
    }
  }

  private async drainQueue(): Promise<void> {
    if (this.isProcessing || this.shuttingDown) {
      return;
    }
    this.isProcessing = true;
    try {
      while (!this.shuttingDown) {
        const processed = await this.processOneJob();
        if (!processed) {
          break;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown job worker poll error';
      this.logger.warn(`Job worker poll failed: ${msg}`);
    } finally {
      this.isProcessing = false;
    }
  }

  private async releaseLockIfRunning(jobId: string): Promise<void> {
    await this.prisma.job.updateMany({
      where: {
        id: jobId,
        status: JobStatus.RUNNING,
      },
      data: {
        status: JobStatus.PENDING,
        lockedAt: null,
      },
    });
  }
}
