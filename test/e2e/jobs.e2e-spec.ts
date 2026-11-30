import { TestJobHandler } from '../../src/jobs/handlers/test-job.handler';
import { JobQueue } from '../../src/jobs/job-queue.interface';
import { JobWakeService } from '../../src/jobs/job-wake.service';
import { JobWorker } from '../../src/jobs/job-worker.service';
import { AppConfigService } from '../../src/config/app-config.service';
import { JobStatus, JobType } from '../../src/generated/prisma/client';
import { createTestApp, TestAppContext } from './test-app.helper';

describe('Jobs Worker & Queue (e2e)', () => {
  let ctx: TestAppContext;
  let jobQueue: JobQueue;
  let worker: JobWorker;
  let config: AppConfigService;
  let wakeService: JobWakeService;
  let testHandler: TestJobHandler;

  beforeAll(async () => {
    ctx = await createTestApp({
      envOverrides: {
        JOB_POLL_INTERVAL_MS: '50',
        JOB_STALE_LOCK_MS: '300',
        JOB_MAX_ATTEMPTS: '3',
      },
    });
    jobQueue = ctx.app.get(JobQueue);
    worker = ctx.app.get(JobWorker);
    config = ctx.app.get(AppConfigService);
    wakeService = ctx.app.get(JobWakeService);
    testHandler = ctx.app.get(TestJobHandler);
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    await ctx.resetDb();
  });

  it('completes the TEST job in two chunks automatically', async () => {
    const job = await jobQueue.enqueue(JobType.TEST, {
      resultFileKey: 'test/two-chunks.txt',
    });

    const finished = await waitForJobStatus(jobQueue, job.id, [JobStatus.DONE, JobStatus.FAILED]);
    expect(finished.status).toBe(JobStatus.DONE);
    expect(finished.cursor).toBe('2');
    expect(finished.totalCount).toBe(2);
    expect(finished.processedCount).toBe(2);
    expect(finished.resultFileKey).toBe('test/two-chunks.txt');
    expect(finished.lockedAt).toBeNull();
  });

  it('claims jobs atomically across concurrent workers (FOR UPDATE SKIP LOCKED)', async () => {
    const job = await ctx.prisma.job.create({
      data: {
        type: JobType.TEST,
        status: JobStatus.PENDING,
        payload: {},
      },
    });

    const workerA = new JobWorker(ctx.prisma, config, ctx.clock, wakeService, [testHandler], false);
    const workerB = new JobWorker(ctx.prisma, config, ctx.clock, wakeService, [testHandler], false);

    const [claimedA, claimedB] = await Promise.all([
      workerA.claimNextJob(),
      workerB.claimNextJob(),
    ]);

    const claimed = [claimedA, claimedB].filter((item) => item !== null);
    expect(claimed).toHaveLength(1);
    expect(claimed[0].id).toBe(job.id);

    // Clean up lock so worker can finish
    await ctx.prisma.job.update({
      where: { id: job.id },
      data: { status: JobStatus.DONE, lockedAt: null },
    });
  });

  it('reclaims stale locks after a simulated crash and resumes from the saved cursor', async () => {
    const staleTime = new Date(ctx.clock.now().getTime() - 5_000);
    const crashedJob = await ctx.prisma.job.create({
      data: {
        type: JobType.TEST,
        status: JobStatus.RUNNING,
        payload: { totalChunks: 4 },
        cursor: '2',
        totalCount: 4,
        processedCount: 2,
        attempts: 1,
        lockedAt: staleTime,
      },
    });

    const restartedWorker = new JobWorker(
      ctx.prisma,
      config,
      ctx.clock,
      wakeService,
      [testHandler],
      false,
    );

    const reclaimed = await restartedWorker.reclaimStaleLocks();
    expect(reclaimed).toBe(1);

    const ran = await restartedWorker.processOneJob();
    expect(ran).toBe(true);

    const done = await ctx.prisma.job.findUniqueOrThrow({ where: { id: crashedJob.id } });
    expect(done.status).toBe(JobStatus.DONE);
    expect(done.cursor).toBe('4');
    expect(done.processedCount).toBe(4);
    expect(done.attempts).toBe(2);
    expect(done.lockedAt).toBeNull();
  });

  it('marks a job FAILED after reaching the maximum attempts limit', async () => {
    const job = await jobQueue.enqueue(JobType.TEST, { alwaysFail: true });

    const failed = await waitForJobStatus(jobQueue, job.id, [JobStatus.FAILED, JobStatus.DONE]);
    expect(failed.status).toBe(JobStatus.FAILED);
    expect(failed.attempts).toBe(3);
    expect(failed.error).toContain('Simulated failure');
    expect(failed.lockedAt).toBeNull();
  });

  it('checkpoints cursor and releases lock on graceful SIGTERM shutdown', async () => {
    // Pause background polling cleanly before testing standalone shutdown behavior
    await worker.shutdown();

    const job = await ctx.prisma.job.create({
      data: {
        type: JobType.TEST,
        status: JobStatus.PENDING,
        payload: { totalChunks: 4, chunkDelayMs: 120 },
      },
    });

    const shutdownWorker = new JobWorker(
      ctx.prisma,
      config,
      ctx.clock,
      wakeService,
      [testHandler],
      false,
    );

    const runPromise = shutdownWorker.processOneJob();
    await new Promise((resolve) => setTimeout(resolve, 40));
    await shutdownWorker.shutdown();
    await runPromise;

    const midState = await ctx.prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(midState.status).toBe(JobStatus.PENDING);
    expect(midState.lockedAt).toBeNull();
    expect(midState.cursor).toBe('1');
    expect(midState.processedCount).toBe(1);

    // A fresh worker resumes from chunk 1 and finishes all 4 chunks
    const resumeWorker = new JobWorker(
      ctx.prisma,
      config,
      ctx.clock,
      wakeService,
      [testHandler],
      false,
    );
    await resumeWorker.processOneJob();

    const completed = await ctx.prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(completed.status).toBe(JobStatus.DONE);
    expect(completed.cursor).toBe('4');
    expect(completed.processedCount).toBe(4);
  });
});

async function waitForJobStatus(
  queue: JobQueue,
  jobId: string,
  targets: JobStatus[],
  timeoutMs = 5000,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = await queue.getJob(jobId);
    if (row && targets.includes(row.status)) {
      return row;
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error(`Timed out waiting for job ${jobId}`);
}
