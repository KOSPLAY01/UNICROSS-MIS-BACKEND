import { Job, JobType } from '../generated/prisma/client';

export interface JobChunkContext {
  shouldStop: () => boolean;
  deadlineMs: number;
}

export interface JobChunkResult {
  done: boolean;
  cursor?: string | null;
  totalCount?: number;
  processedCount?: number;
  failedCount?: number;
  resultFileKey?: string | null;
  payloadPatch?: Record<string, unknown>;
}

export interface JobHandler {
  readonly type: JobType;
  processChunk(job: Job, context: JobChunkContext): Promise<JobChunkResult>;
}
