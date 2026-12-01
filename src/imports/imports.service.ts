import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { nanoid } from 'nanoid';
import { buildPaginatedResult, PaginatedResult } from '../common/pagination/pagination.dto';
import { AppConfigService } from '../config/app-config.service';
import { ImportStage, JobStatus, JobType } from '../generated/prisma/client';
import { JobWakeService } from '../jobs/job-wake.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import {
  CreateImportDto,
  ImportCommitDto,
  ImportJobViewDto,
  ImportReportResponseDto,
  ImportRowsQueryDto,
  ImportRowViewDto,
  ImportUploadUrlDto,
  ImportUploadUrlResponseDto,
  MAX_IMPORT_SIZE_BYTES,
} from './dto/imports.dto';

@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
    private readonly jobWake: JobWakeService,
  ) {}

  async createUploadUrl(dto: ImportUploadUrlDto): Promise<ImportUploadUrlResponseDto> {
    if (dto.sizeBytes > MAX_IMPORT_SIZE_BYTES) {
      throw new BadRequestException('Import file exceeds 10 MB maximum');
    }
    const ext =
      dto.extension ??
      (dto.contentType.includes('csv') || dto.contentType === 'text/plain' ? 'csv' : 'xlsx');
    const key = `tmp/imports/${nanoid(16)}.${ext}`;
    const uploadUrl = await this.storage.createPresignedPutUrl(key, dto.contentType, 300);
    return {
      uploadUrl,
      key,
      expiresInSeconds: 300,
    };
  }

  async createImportJob(dto: CreateImportDto, adminId: string): Promise<ImportJobViewDto> {
    if (!dto.fileKey.startsWith('tmp/imports/')) {
      throw new BadRequestException('fileKey must be an uploaded import object under tmp/imports/');
    }
    const head = await this.storage.headObject(dto.fileKey);
    if (!head) {
      throw new BadRequestException('Uploaded import file was not found in storage');
    }
    if (head.contentLength !== undefined && head.contentLength > MAX_IMPORT_SIZE_BYTES) {
      throw new BadRequestException('Import file exceeds 10 MB maximum');
    }

    const importJobId = crypto.randomUUID();
    const created = await this.prisma.$transaction(async (tx) => {
      const job = await tx.job.create({
        data: {
          type: JobType.IMPORT,
          status: JobStatus.PENDING,
          payload: { action: 'PARSE', importJobId },
          totalCount: 0,
          createdById: adminId,
        },
      });
      return tx.importJob.create({
        data: {
          id: importJobId,
          jobId: job.id,
          type: dto.type,
          duplicatePolicy: dto.duplicatePolicy,
          fileKey: dto.fileKey,
          stage: ImportStage.PARSING,
          createdById: adminId,
        },
        include: { job: true },
      });
    });

    this.jobWake.notify();
    return this.toViewDto(created);
  }

  async getImportJob(id: string): Promise<ImportJobViewDto> {
    const job = await this.prisma.importJob.findUnique({
      where: { id },
      include: { job: true },
    });
    if (!job) {
      throw new NotFoundException('Import job not found');
    }
    return this.toViewDto(job);
  }

  async listImportRows(
    id: string,
    query: ImportRowsQueryDto,
  ): Promise<PaginatedResult<ImportRowViewDto>> {
    const exists = await this.prisma.importJob.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException('Import job not found');
    }

    const where = {
      importJobId: id,
      ...(query.status ? { status: query.status } : {}),
    };
    const skip = (query.page - 1) * query.limit;

    const [rows, total] = await Promise.all([
      this.prisma.importRow.findMany({
        where,
        orderBy: [{ rowNumber: 'asc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.importRow.count({ where }),
    ]);

    const mapped: ImportRowViewDto[] = rows.map((r) => ({
      id: r.id,
      sheet: r.sheet,
      rowNumber: r.rowNumber,
      status: r.status,
      messages: Array.isArray(r.messages)
        ? r.messages.map((m) => (typeof m === 'string' ? m : JSON.stringify(m)))
        : [],
      raw: (r.raw ?? {}) as Record<string, unknown>,
      normalized: (r.normalized ?? null) as Record<string, unknown> | null,
      targetRecordId: r.targetRecordId,
    }));

    return buildPaginatedResult(mapped, total, query.page, query.limit);
  }

  async commitImportJob(
    id: string,
    dto: ImportCommitDto,
    adminId: string,
  ): Promise<{
    jobId: string;
    importJobId: string;
    stage: ImportStage;
    status: JobStatus;
    type: JobType;
  }> {
    const importJob = await this.prisma.importJob.findUnique({
      where: { id },
    });
    if (!importJob) {
      throw new NotFoundException('Import job not found');
    }
    if (importJob.stage === ImportStage.PARSING) {
      throw new ConflictException('Import file is still being parsed and validated');
    }
    if (importJob.stage === ImportStage.COMMITTING || importJob.stage === ImportStage.DONE) {
      throw new ConflictException('Import job has already been committed');
    }

    if (importJob.errorCount > 0 && !dto.skipErrors) {
      throw new BadRequestException({
        message: 'Import has unresolved error rows; set skipErrors=true to import valid rows only',
        details: { errorCount: importJob.errorCount },
      });
    }

    const commitJob = await this.prisma.$transaction(async (tx) => {
      const createdJob = await tx.job.create({
        data: {
          type: JobType.IMPORT,
          status: JobStatus.PENDING,
          payload: {
            action: 'COMMIT',
            importJobId: importJob.id,
            skipErrors: Boolean(dto.skipErrors),
          },
          totalCount: importJob.readyCount + importJob.warningCount,
          createdById: adminId,
        },
      });
      await tx.importJob.update({
        where: { id: importJob.id },
        data: { stage: ImportStage.COMMITTING },
      });
      return createdJob;
    });

    this.jobWake.notify();

    return {
      jobId: commitJob.id,
      importJobId: importJob.id,
      stage: ImportStage.COMMITTING,
      status: commitJob.status,
      type: commitJob.type,
    };
  }

  async getReportUrl(id: string): Promise<ImportReportResponseDto> {
    const importJob = await this.prisma.importJob.findUnique({
      where: { id },
      select: { id: true, stage: true, reportFileKey: true },
    });
    if (!importJob) {
      throw new NotFoundException('Import job not found');
    }
    if (!importJob.reportFileKey) {
      throw new ConflictException('Import commit report is not ready yet');
    }

    const ttl = this.config.downloadSignedUrlTtlSeconds;
    const downloadUrl = await this.storage.createPresignedGetUrl(importJob.reportFileKey, ttl);
    return {
      importJobId: importJob.id,
      downloadUrl,
      expiresInSeconds: ttl,
    };
  }

  private toViewDto(row: {
    id: string;
    jobId: string;
    type: ImportJobViewDto['type'];
    duplicatePolicy: ImportJobViewDto['duplicatePolicy'];
    fileKey: string;
    stage: ImportJobViewDto['stage'];
    totalRows: number;
    readyCount: number;
    warningCount: number;
    errorCount: number;
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    reportFileKey: string | null;
    createdAt: Date;
    updatedAt: Date;
    job: { status: JobStatus; error: string | null };
  }): ImportJobViewDto {
    return {
      id: row.id,
      jobId: row.jobId,
      type: row.type,
      duplicatePolicy: row.duplicatePolicy,
      fileKey: row.fileKey,
      stage: row.stage,
      jobStatus: row.job.status,
      totalRows: row.totalRows,
      readyCount: row.readyCount,
      warningCount: row.warningCount,
      errorCount: row.errorCount,
      createdCount: row.createdCount,
      updatedCount: row.updatedCount,
      skippedCount: row.skippedCount,
      reportFileKey: row.reportFileKey,
      error: row.job.error,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
