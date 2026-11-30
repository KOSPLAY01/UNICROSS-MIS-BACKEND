import { Injectable } from '@nestjs/common';
import { Job, JobType } from '../../generated/prisma/client';
import { JobChunkContext, JobChunkResult, JobHandler } from '../job-handler.interface';

interface TestJobPayload {
  totalChunks?: number;
  chunkDelayMs?: number;
  failAtChunk?: number;
  alwaysFail?: boolean;
  resultFileKey?: string;
}

@Injectable()
export class TestJobHandler implements JobHandler {
  readonly type = JobType.TEST;

  async processChunk(job: Job, _context: JobChunkContext): Promise<JobChunkResult> {
    const payload = (job.payload ?? {}) as TestJobPayload;
    const totalChunks = Math.max(2, payload.totalChunks ?? 2);
    const currentIndex = job.cursor ? Number.parseInt(job.cursor, 10) : 0;
    const nextIndex = Number.isNaN(currentIndex) ? 1 : currentIndex + 1;

    if (payload.chunkDelayMs && payload.chunkDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, payload.chunkDelayMs));
    }

    if (payload.alwaysFail) {
      throw new Error(`Simulated failure at chunk ${nextIndex}`);
    }

    if (payload.failAtChunk === nextIndex && job.attempts <= 1) {
      throw new Error(`Transient failure at chunk ${nextIndex}`);
    }

    const done = nextIndex >= totalChunks;

    return {
      done,
      cursor: String(nextIndex),
      totalCount: totalChunks,
      processedCount: nextIndex,
      resultFileKey: done ? (payload.resultFileKey ?? `test-jobs/${job.id}.txt`) : null,
    };
  }
}
