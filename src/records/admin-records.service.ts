import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ClockService } from '../common/clock/clock.service';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { buildPaginatedResult, PaginatedResult } from '../common/pagination/pagination.dto';
import { AppConfigService } from '../config/app-config.service';
import {
  HolderType,
  JobStatus,
  JobType,
  Prisma,
  RecordStatus,
  Role,
} from '../generated/prisma/client';
import { JobQueue } from '../jobs/job-queue.interface';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { StorageService } from '../storage/storage.service';
import {
  CreateStaffDto,
  CreateStudentDto,
  UpdateStaffDto,
  UpdateStudentDto,
} from './dto/profile-inputs.dto';
import {
  BulkApproveItemResultDto,
  BulkApproveResponseDto,
  ExportJobResponseDto,
  JobStatusResponseDto,
  PhotoConfirmDto,
  PhotoConfirmResponseDto,
  PhotoUploadUrlDto,
  PhotoUploadUrlResponseDto,
  ReturnRecordDto,
  StaffListQueryDto,
  StaffRecordViewDto,
  StudentListQueryDto,
  StudentRecordViewDto,
  UpdateRecordStatusDto,
} from './dto/records-actions.dto';
import { buildStaffWhere, buildStudentWhere } from './export-filters.util';
import { PhotoService } from './photo.service';
import {
  RecordSerializerService,
  STAFF_DETAIL_INCLUDE,
  STUDENT_DETAIL_INCLUDE,
} from './record-serializer.service';
import { RecordValidationService } from './record-validation.service';

export const RECORD_APPROVED_EVENT = 'record.approved';
export const RECORDS_APPROVED_BATCH_EVENT = 'records.approved.batch';

export interface RecordApprovedEventPayload {
  holderType: HolderType;
  recordId: string;
  approvedById: string;
}

export interface RecordsApprovedBatchEventPayload {
  holderType: HolderType;
  recordIds: string[];
  approvedById: string;
}

@Injectable()
export class AdminRecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly serializer: RecordSerializerService,
    private readonly validation: RecordValidationService,
    private readonly photoService: PhotoService,
    private readonly mail: MailService,
    private readonly clock: ClockService,
    private readonly jobQueue: JobQueue,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
    private readonly eventEmitter: EventEmitter2,
    private readonly settingsService: SettingsService,
  ) {}

  async listStudents(query: StudentListQueryDto): Promise<PaginatedResult<StudentRecordViewDto>> {
    const maxExtraYears =
      query.exceedsMax !== undefined
        ? (await this.settingsService.getProgressionSettings()).maxExtraYears
        : 2;
    const where = buildStudentWhere(query, maxExtraYears);
    const skip = (query.page - 1) * query.limit;
    const sortBy = query.sortBy ?? 'createdAt';
    const sortOrder = query.sortOrder ?? 'desc';
    const orderBy: Prisma.StudentOrderByWithRelationInput[] = [
      { [sortBy]: sortOrder },
      { id: 'asc' },
    ];

    const [rows, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        skip,
        take: query.limit,
        orderBy,
        include: STUDENT_DETAIL_INCLUDE,
      }),
      this.prisma.student.count({ where }),
    ]);

    const serialized = await Promise.all(rows.map((r) => this.serializer.serializeStudent(r)));
    return buildPaginatedResult(serialized, total, query.page, query.limit);
  }

  async getStudent(id: string): Promise<StudentRecordViewDto> {
    const student = await this.prisma.student.findUnique({
      where: { id },
      include: STUDENT_DETAIL_INCLUDE,
    });
    if (!student) throw new NotFoundException('Student not found');
    return this.serializer.serializeStudent(student);
  }

  async createStudent(dto: CreateStudentDto, adminId: string): Promise<StudentRecordViewDto> {
    const validated = await this.validation.validateStudent(dto, null, 'admin-create');
    const now = this.clock.now();

    const created = await this.prisma.$transaction(async (tx) => {
      const student = await tx.student.create({
        data: {
          ...(validated.data as Prisma.StudentUncheckedCreateInput),
          status: RecordStatus.APPROVED,
          approvedAt: now,
          approvedById: adminId,
        },
      });

      if (validated.guardians && validated.guardians.length > 0) {
        await tx.guardian.createMany({
          data: validated.guardians.map((g) => ({
            studentId: student.id,
            title: g.title ?? null,
            name: g.name,
            phone: g.phone,
            address: g.address,
            relationship: g.relationship,
          })),
        });
      }

      return tx.student.findUniqueOrThrow({
        where: { id: student.id },
        include: STUDENT_DETAIL_INCLUDE,
      });
    });

    await this.emitApprovedEvent(HolderType.STUDENT, created.id, adminId);
    return this.serializer.serializeStudent(created);
  }

  async updateStudent(id: string, dto: UpdateStudentDto): Promise<StudentRecordViewDto> {
    const existing = await this.prisma.student.findUnique({
      where: { id },
      include: STUDENT_DETAIL_INCLUDE,
    });
    if (!existing) throw new NotFoundException('Student not found');

    const validated = await this.validation.validateStudent(dto, existing, 'admin-update');

    const updated = await this.prisma.$transaction(async (tx) => {
      if (validated.guardians !== undefined) {
        await tx.guardian.deleteMany({ where: { studentId: id } });
        if (validated.guardians.length > 0) {
          await tx.guardian.createMany({
            data: validated.guardians.map((g) => ({
              studentId: id,
              title: g.title ?? null,
              name: g.name,
              phone: g.phone,
              address: g.address,
              relationship: g.relationship,
            })),
          });
        }
      }

      return tx.student.update({
        where: { id },
        data: validated.data,
        include: STUDENT_DETAIL_INCLUDE,
      });
    });

    return this.serializer.serializeStudent(updated);
  }

  async updateStudentStatus(id: string, dto: UpdateRecordStatusDto): Promise<StudentRecordViewDto> {
    const existing = await this.prisma.student.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!existing) throw new NotFoundException('Student not found');

    this.assertStatusTransitionValid(existing.status, dto.status, dto.reason);

    const updated = await this.prisma.student.update({
      where: { id },
      data: {
        status: dto.status,
        statusReason: dto.status === 'INACTIVE' ? dto.reason!.trim() : null,
      },
      include: STUDENT_DETAIL_INCLUDE,
    });

    return this.serializer.serializeStudent(updated);
  }

  async approveStudent(id: string, adminId: string): Promise<StudentRecordViewDto> {
    const existing = await this.prisma.student.findUnique({
      where: { id },
      include: { user: { select: { email: true } } },
    });
    if (!existing) throw new NotFoundException('Student not found');
    if (existing.status !== RecordStatus.PENDING) {
      throw new ConflictException('Only PENDING student records can be approved');
    }

    const updated = await this.prisma.student.update({
      where: { id },
      data: {
        status: RecordStatus.APPROVED,
        approvedAt: this.clock.now(),
        approvedById: adminId,
        returnReason: null,
      },
      include: STUDENT_DETAIL_INCLUDE,
    });

    await this.emitApprovedEvent(HolderType.STUDENT, id, adminId);

    const recipient = updated.email ?? existing.user?.email;
    if (recipient) {
      await this.mail.sendRecordApproved({ to: recipient, recordType: 'STUDENT' });
    }

    return this.serializer.serializeStudent(updated);
  }

  async returnStudent(id: string, dto: ReturnRecordDto): Promise<StudentRecordViewDto> {
    const existing = await this.prisma.student.findUnique({
      where: { id },
      include: { user: { select: { email: true } } },
    });
    if (!existing) throw new NotFoundException('Student not found');
    if (existing.status !== RecordStatus.PENDING) {
      throw new ConflictException('Only PENDING student records can be returned');
    }

    const reason = dto.reason.trim();
    const updated = await this.prisma.student.update({
      where: { id },
      data: {
        status: RecordStatus.RETURNED,
        returnReason: reason,
      },
      include: STUDENT_DETAIL_INCLUDE,
    });

    const recipient = updated.email ?? existing.user?.email;
    if (recipient) {
      await this.mail.sendRecordReturned({ to: recipient, recordType: 'STUDENT', reason });
    }

    return this.serializer.serializeStudent(updated);
  }

  async bulkApproveStudents(ids: string[], adminId: string): Promise<BulkApproveResponseDto> {
    const results: BulkApproveItemResultDto[] = [];
    let approvedCount = 0;

    for (const id of ids) {
      const existing = await this.prisma.student.findUnique({
        where: { id },
        include: { user: { select: { email: true } } },
      });
      if (!existing) {
        results.push({ id, status: 'NOT_FOUND', message: 'Student not found' });
        continue;
      }
      if (existing.status !== RecordStatus.PENDING) {
        results.push({
          id,
          status: 'SKIPPED',
          message: `Record is ${existing.status}, expected PENDING`,
        });
        continue;
      }

      const updated = await this.prisma.student.update({
        where: { id },
        data: {
          status: RecordStatus.APPROVED,
          approvedAt: this.clock.now(),
          approvedById: adminId,
          returnReason: null,
        },
        select: { id: true, email: true },
      });

      await this.emitApprovedEvent(HolderType.STUDENT, id, adminId);

      const recipient = updated.email ?? existing.user?.email;
      if (recipient) {
        await this.mail.sendRecordApproved({ to: recipient, recordType: 'STUDENT' });
      }

      approvedCount += 1;
      results.push({ id, status: 'APPROVED' });
    }

    return { results, approvedCount };
  }

  // STAFF CRUD & WORKFLOW

  async listStaff(query: StaffListQueryDto): Promise<PaginatedResult<StaffRecordViewDto>> {
    const where = buildStaffWhere(query);
    const skip = (query.page - 1) * query.limit;
    const sortBy = query.sortBy ?? 'createdAt';
    const sortOrder = query.sortOrder ?? 'desc';
    const orderBy: Prisma.StaffOrderByWithRelationInput[] = [
      { [sortBy]: sortOrder },
      { id: 'asc' },
    ];

    const [rows, total] = await Promise.all([
      this.prisma.staff.findMany({
        where,
        skip,
        take: query.limit,
        orderBy,
        include: STAFF_DETAIL_INCLUDE,
      }),
      this.prisma.staff.count({ where }),
    ]);

    const serialized = await Promise.all(rows.map((r) => this.serializer.serializeStaff(r)));
    return buildPaginatedResult(serialized, total, query.page, query.limit);
  }

  async getStaff(id: string): Promise<StaffRecordViewDto> {
    const staff = await this.prisma.staff.findUnique({
      where: { id },
      include: STAFF_DETAIL_INCLUDE,
    });
    if (!staff) throw new NotFoundException('Staff member not found');
    return this.serializer.serializeStaff(staff);
  }

  async createStaff(dto: CreateStaffDto, adminId: string): Promise<StaffRecordViewDto> {
    const validated = await this.validation.validateStaff(dto, null, 'admin-create');
    const now = this.clock.now();

    const created = await this.prisma.$transaction(async (tx) => {
      const staff = await tx.staff.create({
        data: {
          ...(validated.data as Prisma.StaffUncheckedCreateInput),
          status: RecordStatus.APPROVED,
          approvedAt: now,
          approvedById: adminId,
        },
      });

      if (validated.qualifications && validated.qualifications.length > 0) {
        await tx.staffQualification.createMany({
          data: validated.qualifications.map((q) => ({
            staffId: staff.id,
            degree: q.degree ?? null,
            field: q.field?.trim() ?? null,
            institution: q.institution?.trim() ?? null,
            year: q.year ?? null,
          })),
        });
      }

      return tx.staff.findUniqueOrThrow({
        where: { id: staff.id },
        include: STAFF_DETAIL_INCLUDE,
      });
    });

    await this.emitApprovedEvent(HolderType.STAFF, created.id, adminId);
    return this.serializer.serializeStaff(created);
  }

  async updateStaff(id: string, dto: UpdateStaffDto): Promise<StaffRecordViewDto> {
    const existing = await this.prisma.staff.findUnique({
      where: { id },
      include: STAFF_DETAIL_INCLUDE,
    });
    if (!existing) throw new NotFoundException('Staff member not found');

    const validated = await this.validation.validateStaff(dto, existing, 'admin-update');

    const updated = await this.prisma.$transaction(async (tx) => {
      if (validated.qualifications !== undefined) {
        await tx.staffQualification.deleteMany({ where: { staffId: id } });
        if (validated.qualifications.length > 0) {
          await tx.staffQualification.createMany({
            data: validated.qualifications.map((q) => ({
              staffId: id,
              degree: q.degree ?? null,
              field: q.field?.trim() ?? null,
              institution: q.institution?.trim() ?? null,
              year: q.year ?? null,
            })),
          });
        }
      }

      return tx.staff.update({
        where: { id },
        data: validated.data,
        include: STAFF_DETAIL_INCLUDE,
      });
    });

    return this.serializer.serializeStaff(updated);
  }

  async updateStaffStatus(id: string, dto: UpdateRecordStatusDto): Promise<StaffRecordViewDto> {
    const existing = await this.prisma.staff.findUnique({
      where: { id },
      select: { id: true, status: true },
    });
    if (!existing) throw new NotFoundException('Staff member not found');

    this.assertStatusTransitionValid(existing.status, dto.status, dto.reason);

    const updated = await this.prisma.staff.update({
      where: { id },
      data: {
        status: dto.status,
        statusReason: dto.status === 'INACTIVE' ? dto.reason!.trim() : null,
      },
      include: STAFF_DETAIL_INCLUDE,
    });

    return this.serializer.serializeStaff(updated);
  }

  async approveStaff(id: string, adminId: string): Promise<StaffRecordViewDto> {
    const existing = await this.prisma.staff.findUnique({
      where: { id },
      include: { user: { select: { email: true } } },
    });
    if (!existing) throw new NotFoundException('Staff member not found');
    if (existing.status !== RecordStatus.PENDING) {
      throw new ConflictException('Only PENDING staff records can be approved');
    }

    const updated = await this.prisma.staff.update({
      where: { id },
      data: {
        status: RecordStatus.APPROVED,
        approvedAt: this.clock.now(),
        approvedById: adminId,
        returnReason: null,
      },
      include: STAFF_DETAIL_INCLUDE,
    });

    await this.emitApprovedEvent(HolderType.STAFF, id, adminId);

    const recipient = updated.email ?? existing.user?.email;
    if (recipient) {
      await this.mail.sendRecordApproved({ to: recipient, recordType: 'STAFF' });
    }

    return this.serializer.serializeStaff(updated);
  }

  async returnStaff(id: string, dto: ReturnRecordDto): Promise<StaffRecordViewDto> {
    const existing = await this.prisma.staff.findUnique({
      where: { id },
      include: { user: { select: { email: true } } },
    });
    if (!existing) throw new NotFoundException('Staff member not found');
    if (existing.status !== RecordStatus.PENDING) {
      throw new ConflictException('Only PENDING staff records can be returned');
    }

    const reason = dto.reason.trim();
    const updated = await this.prisma.staff.update({
      where: { id },
      data: {
        status: RecordStatus.RETURNED,
        returnReason: reason,
      },
      include: STAFF_DETAIL_INCLUDE,
    });

    const recipient = updated.email ?? existing.user?.email;
    if (recipient) {
      await this.mail.sendRecordReturned({ to: recipient, recordType: 'STAFF', reason });
    }

    return this.serializer.serializeStaff(updated);
  }

  async bulkApproveStaff(ids: string[], adminId: string): Promise<BulkApproveResponseDto> {
    const results: BulkApproveItemResultDto[] = [];
    let approvedCount = 0;

    for (const id of ids) {
      const existing = await this.prisma.staff.findUnique({
        where: { id },
        include: { user: { select: { email: true } } },
      });
      if (!existing) {
        results.push({ id, status: 'NOT_FOUND', message: 'Staff member not found' });
        continue;
      }
      if (existing.status !== RecordStatus.PENDING) {
        results.push({
          id,
          status: 'SKIPPED',
          message: `Record is ${existing.status}, expected PENDING`,
        });
        continue;
      }

      const updated = await this.prisma.staff.update({
        where: { id },
        data: {
          status: RecordStatus.APPROVED,
          approvedAt: this.clock.now(),
          approvedById: adminId,
          returnReason: null,
        },
        select: { id: true, email: true },
      });

      await this.emitApprovedEvent(HolderType.STAFF, id, adminId);

      const recipient = updated.email ?? existing.user?.email;
      if (recipient) {
        await this.mail.sendRecordApproved({ to: recipient, recordType: 'STAFF' });
      }

      approvedCount += 1;
      results.push({ id, status: 'APPROVED' });
    }

    return { results, approvedCount };
  }

  // ADMIN PHOTO & EXPORTS & JOBS

  issueAdminPhotoUploadUrl(
    holderType: HolderType,
    recordId: string,
    dto: PhotoUploadUrlDto,
  ): Promise<PhotoUploadUrlResponseDto> {
    return this.photoService.issueUploadUrl({ holderType, recordId, dto, isAdmin: true });
  }

  confirmAdminPhotoUpload(
    holderType: HolderType,
    recordId: string,
    dto: PhotoConfirmDto,
  ): Promise<PhotoConfirmResponseDto> {
    return this.photoService.confirmUpload({
      holderType,
      recordId,
      key: dto.key,
      isAdmin: true,
    });
  }

  async enqueueExportJob(
    target: 'STUDENTS' | 'STAFF',
    filters: StudentListQueryDto | StaffListQueryDto,
    createdById: string,
  ): Promise<ExportJobResponseDto> {
    const { page: _p, limit: _l, sortBy: _s, sortOrder: _o, ...filterPayload } = filters;
    const job = await this.jobQueue.enqueue(
      JobType.EXPORT,
      {
        target,
        filters: filterPayload,
      },
      { createdById },
    );

    return {
      jobId: job.id,
      status: job.status,
      type: job.type,
    };
  }

  async getJobStatus(jobId: string, caller: AuthenticatedUser): Promise<JobStatusResponseDto> {
    const job = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!job) {
      throw new NotFoundException('Job not found');
    }

    if (caller.role !== Role.ADMIN && job.createdById !== caller.id) {
      throw new ForbiddenException('You do not have permission to view this job');
    }

    const downloadUrl =
      job.status === JobStatus.DONE && job.resultFileKey
        ? await this.storage.createPresignedGetUrl(
            job.resultFileKey,
            this.config.downloadSignedUrlTtlSeconds,
          )
        : null;

    return {
      id: job.id,
      type: job.type,
      status: job.status,
      totalCount: job.totalCount,
      processedCount: job.processedCount,
      failedCount: job.failedCount,
      error: job.error,
      downloadUrl,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
  }

  private assertStatusTransitionValid(
    current: RecordStatus,
    next: 'INACTIVE' | 'APPROVED',
    reason?: string,
  ): void {
    if (next === 'INACTIVE') {
      if (current !== RecordStatus.APPROVED) {
        throw new ConflictException('Only APPROVED records can be deactivated');
      }
      if (!reason || reason.trim().length < 2) {
        throw new BadRequestException('A reason is required when deactivating a record');
      }
      return;
    }

    if (current !== RecordStatus.INACTIVE) {
      throw new ConflictException('Only INACTIVE records can be reactivated');
    }
  }

  private async emitApprovedEvent(
    holderType: HolderType,
    recordId: string,
    approvedById: string,
  ): Promise<void> {
    const payload: RecordApprovedEventPayload = {
      holderType,
      recordId,
      approvedById,
    };
    await this.eventEmitter.emitAsync(RECORD_APPROVED_EVENT, payload);
  }
}
