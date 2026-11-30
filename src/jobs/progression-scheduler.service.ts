import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AppConfigService } from '../config/app-config.service';
import { ProgressionTrigger } from '../generated/prisma/client';
import { ProgressionExecutionResult, ProgressionService } from '../progression/progression.service';

export type ProgressionCheckResult = ProgressionExecutionResult;

@Injectable()
export class ProgressionSchedulerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ProgressionSchedulerService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly progressionService: ProgressionService,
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
  ): Promise<ProgressionExecutionResult> {
    const result = await this.progressionService.runCurrentSession({
      trigger,
      fromScheduler: true,
    });
    if (result.ran) {
      this.logger.log(
        `Yearly progression executed [runId=${result.runId}, sessionId=${result.sessionId}]`,
      );
    }
    return result;
  }
}
