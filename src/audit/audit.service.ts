import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { buildPaginatedResult, PaginatedResult } from '../common/pagination/pagination.dto';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { sanitizeAuditValue } from './audit-sanitizer';
import { AuditLogItemDto, AuditLogsQueryDto, RecordHistoryQueryDto } from './dto/audit-log.dto';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ENTITY_ALIASES: Record<string, string> = {
  student: 'Student',
  students: 'Student',
  staff: 'Staff',
  'id-card': 'IdCard',
  'id-cards': 'IdCard',
  idcard: 'IdCard',
  idcards: 'IdCard',
  campus: 'Campus',
  campuses: 'Campus',
  orgunit: 'OrgUnit',
  'org-unit': 'OrgUnit',
  faculty: 'OrgUnit',
  faculties: 'OrgUnit',
  department: 'OrgUnit',
  departments: 'OrgUnit',
  programme: 'Programme',
  programmes: 'Programme',
  rank: 'Rank',
  ranks: 'Rank',
  staffcategory: 'StaffCategory',
  'staff-category': 'StaffCategory',
  'staff-categories': 'StaffCategory',
  entrymode: 'EntryMode',
  'entry-mode': 'EntryMode',
  'entry-modes': 'EntryMode',
  academicsession: 'AcademicSession',
  session: 'AcademicSession',
  sessions: 'AcademicSession',
  setting: 'Setting',
  settings: 'Setting',
  importjob: 'ImportJob',
  import: 'ImportJob',
  imports: 'ImportJob',
  progressionrun: 'ProgressionRun',
  progression: 'ProgressionRun',
  idcardbatch: 'IdCardBatch',
  batch: 'IdCardBatch',
};

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: {
    userId?: string | null;
    action: string;
    entity: string;
    entityId?: string | null;
    before?: unknown;
    after?: unknown;
    ip?: string | null;
    userAgent?: string | null;
    redactAuthCode?: boolean;
  }): Promise<void> {
    const sanitizeOpts = { redactAuthCode: input.redactAuthCode };
    const before =
      input.before !== undefined ? sanitizeAuditValue(input.before, sanitizeOpts) : null;
    const after = input.after !== undefined ? sanitizeAuditValue(input.after, sanitizeOpts) : null;

    await this.prisma.auditLog.create({
      data: {
        userId: input.userId ?? null,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        before: before === null ? Prisma.JsonNull : (before as Prisma.InputJsonValue),
        after: after === null ? Prisma.JsonNull : (after as Prisma.InputJsonValue),
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
      },
    });
  }

  async findAll(query: AuditLogsQueryDto): Promise<PaginatedResult<AuditLogItemDto>> {
    const andConditions: Prisma.AuditLogWhereInput[] = [];

    if (query.userId) andConditions.push({ userId: query.userId });
    if (query.method) {
      andConditions.push({ action: { startsWith: `${query.method} ` } });
    }
    if (query.action) {
      andConditions.push({ action: { contains: query.action.trim(), mode: 'insensitive' } });
    }
    if (query.entity) {
      andConditions.push({ entity: { equals: query.entity.trim(), mode: 'insensitive' } });
    }
    if (query.entityId) {
      andConditions.push({ entityId: query.entityId.trim() });
    }
    if (query.ip) {
      andConditions.push({ ip: { contains: query.ip.trim(), mode: 'insensitive' } });
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      andConditions.push({
        OR: [
          { action: { contains: q, mode: 'insensitive' } },
          { entity: { contains: q, mode: 'insensitive' } },
          { entityId: { contains: q, mode: 'insensitive' } },
          { ip: { contains: q, mode: 'insensitive' } },
          { user: { email: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }

    if (query.from || query.to) {
      const createdAt: Prisma.DateTimeFilter = {};
      if (query.from) {
        createdAt.gte = parseDateBoundary(query.from, 'start');
      }
      if (query.to) {
        createdAt.lte = parseDateBoundary(query.to, 'end');
      }
      andConditions.push({ createdAt });
    }

    const where: Prisma.AuditLogWhereInput =
      andConditions.length > 0 ? { AND: andConditions } : {};

    const skip = (query.page - 1) * query.limit;
    const orderDirection = query.sortOrder ?? 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: orderDirection }, { id: orderDirection }],
        skip,
        take: query.limit,
        include: {
          user: { select: { email: true } },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map((r) => ({
        id: r.id,
        userId: r.userId,
        userEmail: r.user?.email ?? null,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        before: r.before,
        after: r.after,
        ip: r.ip,
        userAgent: r.userAgent,
        createdAt: r.createdAt,
      })),
      total,
      query.page,
      query.limit,
    );
  }

  async getRecordHistory(
    rawEntity: string,
    id: string,
    query: RecordHistoryQueryDto,
  ): Promise<PaginatedResult<AuditLogItemDto>> {
    const canonicalEntity = ENTITY_ALIASES[rawEntity.trim().toLowerCase()];
    if (!canonicalEntity) {
      throw new BadRequestException(`Unsupported audit history entity "${rawEntity}"`);
    }

    if (canonicalEntity !== 'Setting' && !UUID_REGEX.test(id)) {
      throw new BadRequestException(`Invalid UUID "${id}" for entity ${canonicalEntity}`);
    }

    const exists = await this.verifyTargetExists(canonicalEntity, id);
    if (!exists) {
      throw new NotFoundException(`${canonicalEntity} record not found`);
    }

    return this.findAll({
      entity: canonicalEntity,
      entityId: id,
      action: query.action,
      userId: query.userId,
      from: query.from,
      to: query.to,
      sortOrder: query.order ?? 'asc',
      page: query.page,
      limit: query.limit,
    });
  }

  private async verifyTargetExists(entity: string, id: string): Promise<boolean> {
    switch (entity) {
      case 'Student':
        return (await this.prisma.student.count({ where: { id } })) > 0;
      case 'Staff':
        return (await this.prisma.staff.count({ where: { id } })) > 0;
      case 'IdCard':
        return (await this.prisma.idCard.count({ where: { id } })) > 0;
      case 'Campus':
        return (await this.prisma.campus.count({ where: { id } })) > 0;
      case 'OrgUnit':
        return (await this.prisma.orgUnit.count({ where: { id } })) > 0;
      case 'Programme':
        return (await this.prisma.programme.count({ where: { id } })) > 0;
      case 'Rank':
        return (await this.prisma.rank.count({ where: { id } })) > 0;
      case 'StaffCategory':
        return (await this.prisma.staffCategory.count({ where: { id } })) > 0;
      case 'EntryMode':
        return (await this.prisma.entryMode.count({ where: { id } })) > 0;
      case 'AcademicSession':
        return (await this.prisma.academicSession.count({ where: { id } })) > 0;
      case 'ImportJob':
        return (await this.prisma.importJob.count({ where: { id } })) > 0;
      case 'ProgressionRun':
        return (await this.prisma.progressionRun.count({ where: { id } })) > 0;
      case 'IdCardBatch':
        return (await this.prisma.idCardBatch.count({ where: { id } })) > 0;
      case 'Setting':
        return id === 'progression';
      default:
        return false;
    }
  }
}

function parseDateBoundary(raw: string, bound: 'start' | 'end'): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return new Date(`${raw.trim()}T${bound === 'start' ? '00:00:00.000' : '23:59:59.999'}Z`);
  }
  return new Date(raw);
}
