import { Job, JobType, Prisma } from '../generated/prisma/client';

export abstract class JobQueue {
  abstract enqueue(
    type: JobType,
    payload: Prisma.InputJsonValue,
    options?: { createdById?: string; totalCount?: number },
  ): Promise<Job>;

  abstract getJob(id: string): Promise<Job | null>;
}
