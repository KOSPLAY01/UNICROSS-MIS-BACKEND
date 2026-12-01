import { Global, Module } from '@nestjs/common';
import { CardBatchJobHandler } from '../id-cards/card-batch-job.handler';
import { ImportJobHandler } from '../imports/import-job.handler';
import { ImportsModule } from '../imports/imports.module';
import { LevelBulkJobHandler } from '../levels/level-bulk-job.handler';
import { ExportJobHandler } from '../records/export-job.handler';
import { TestJobHandler } from './handlers/test-job.handler';
import { InternalController } from './internal.controller';
import { JobQueue } from './job-queue.interface';
import { JobWakeService } from './job-wake.service';
import { JOB_HANDLERS, JobWorker } from './job-worker.service';
import { PostgresJobQueue } from './postgres-job-queue.service';
import { ProgressionSchedulerService } from './progression-scheduler.service';

@Global()
@Module({
  imports: [ImportsModule],
  controllers: [InternalController],
  providers: [
    JobWakeService,
    TestJobHandler,
    ExportJobHandler,
    ImportJobHandler,
    LevelBulkJobHandler,
    {
      provide: JOB_HANDLERS,
      inject: [
        TestJobHandler,
        ExportJobHandler,
        ImportJobHandler,
        LevelBulkJobHandler,
        CardBatchJobHandler,
      ],
      useFactory: (
        testHandler: TestJobHandler,
        exportHandler: ExportJobHandler,
        importHandler: ImportJobHandler,
        levelBulkHandler: LevelBulkJobHandler,
        cardBatchHandler: CardBatchJobHandler,
      ) => [testHandler, exportHandler, importHandler, levelBulkHandler, cardBatchHandler],
    },
    JobWorker,
    PostgresJobQueue,
    {
      provide: JobQueue,
      useExisting: PostgresJobQueue,
    },
    ProgressionSchedulerService,
  ],
  exports: [JobQueue, JobWorker, ProgressionSchedulerService, JobWakeService],
})
export class JobsModule {}
