import { Global, Module } from '@nestjs/common';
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
  controllers: [InternalController],
  providers: [
    JobWakeService,
    TestJobHandler,
    ExportJobHandler,
    {
      provide: JOB_HANDLERS,
      inject: [TestJobHandler, ExportJobHandler],
      useFactory: (testHandler: TestJobHandler, exportHandler: ExportJobHandler) => [
        testHandler,
        exportHandler,
      ],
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
