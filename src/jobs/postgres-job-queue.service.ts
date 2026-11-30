import { Injectable } from '@nestjs/common';
import { Job, JobStatus, JobType, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { JobQueue } from './job-queue.interface';
import { JobWakeService } from './job-wake.service';

@Injectable()
export class PostgresJobQueue extends JobQueue {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wakeService: JobWakeService,
  ) {
    super();
  }

  async enqueue(
    type: JobType,
    payload: Prisma.InputJsonValue,
    options?: { createdById?: string; totalCount?: number },
  ): Promise<Job> {
    const job = await this.prisma.job.create({
      data: {
        type,
        status: JobStatus.PENDING,
        payload,
        totalCount: options?.totalCount ?? 0,
        createdById: options?.createdById ?? null,
      },
    });

    this.wakeService.notify();
    return job;
  }

  getJob(id: string): Promise<Job | null> {
    return this.prisma.job.findUnique({ where: { id } });
  }
}
