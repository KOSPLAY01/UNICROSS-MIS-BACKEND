import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { buildPaginatedResult, PaginatedResult } from '../common/pagination/pagination.dto';
import { PrismaService } from '../prisma/prisma.service';
import { sanitizeAuditValue } from './audit-sanitizer';
import { AuditLogItemDto, AuditLogsQueryDto } from './dto/audit-log.dto';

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
    const where: Prisma.AuditLogWhereInput = {};

    if (query.userId) where.userId = query.userId;
    if (query.action) {
      where.action = { contains: query.action.trim(), mode: 'insensitive' };
    }
    if (query.entity) {
      where.entity = { equals: query.entity.trim(), mode: 'insensitive' };
    }
    if (query.entityId) {
      where.entityId = query.entityId.trim();
    }

    if (query.from || query.to) {
      where.createdAt = {};
      if (query.from) {
        where.createdAt.gte = parseDateBoundary(query.from, 'start');
      }
      if (query.to) {
        where.createdAt.lte = parseDateBoundary(query.to, 'end');
      }
    }

    const skip = (query.page - 1) * query.limit;
    const [data, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return buildPaginatedResult(data, total, query.page, query.limit);
  }
}

function parseDateBoundary(raw: string, bound: 'start' | 'end'): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return new Date(`${raw.trim()}T${bound === 'start' ? '00:00:00.000' : '23:59:59.999'}Z`);
  }
  return new Date(raw);
}
