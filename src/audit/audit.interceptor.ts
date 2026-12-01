import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { concatMap, from, Observable } from 'rxjs';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { AUDIT_CONFIG_KEY, AuditRouteConfig, SKIP_AUDIT_KEY } from './audit.decorator';
import { AuditService } from './audit.service';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

type AuthenticatedRequest = Request & {
  user?: AuthenticatedUser;
};

function paramString(request: Request, key: string): string | undefined {
  const value = request.params?.[key];
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (!MUTATING_METHODS.has(request.method.toUpperCase())) {
      return next.handle();
    }

    const skipAudit = this.reflector.getAllAndOverride<boolean>(SKIP_AUDIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (skipAudit || request.path.startsWith('/api/v1/internal/')) {
      return next.handle();
    }

    const meta = this.reflector.getAllAndOverride<AuditRouteConfig>(AUDIT_CONFIG_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const entityInfo = this.resolveEntityInfo(request, meta);
    const redactAuthCode = request.path.includes('/auth/') || request.path.includes('/claim');

    return from(this.fetchBeforeSnapshot(entityInfo, request)).pipe(
      concatMap((before) =>
        next.handle().pipe(
          concatMap(async (responseBody: unknown): Promise<unknown> => {
            const after = this.resolveAfterSnapshot(responseBody, request);
            const entityId = this.resolveEntityId(entityInfo, request, responseBody);
            const userId = request.user?.id ?? extractNestedUserId(responseBody) ?? null;
            const action = `${request.method.toUpperCase()} ${request.path}`;

            await this.auditService.record({
              userId,
              action,
              entity: entityInfo.entity,
              entityId,
              before,
              after,
              ip: request.ip ?? null,
              userAgent:
                typeof request.headers['user-agent'] === 'string'
                  ? request.headers['user-agent']
                  : null,
              redactAuthCode,
            });

            return responseBody;
          }),
        ),
      ),
    );
  }

  private resolveEntityInfo(
    request: Request,
    meta?: AuditRouteConfig,
  ): { entity: string; idParam: string; listType?: string } {
    if (meta) {
      return { entity: meta.entity, idParam: meta.idParam ?? 'id' };
    }

    const listType = paramString(request, 'type');
    if (request.path.includes('/lists/') && listType) {
      return {
        entity: mapListTypeToEntity(listType),
        idParam: 'id',
        listType,
      };
    }
    if (request.path.includes('/entry-rules')) {
      return { entity: 'ProgrammeEntryRule', idParam: 'entryModeId' };
    }
    if (request.path.includes('/sessions/') && request.path.includes('/set-current')) {
      return { entity: 'AcademicSession', idParam: 'id' };
    }
    if (request.path.includes('/ranks/') && request.path.includes('/aliases')) {
      return { entity: 'RankAlias', idParam: 'id' };
    }
    if (request.path.includes('/settings/progression')) {
      return { entity: 'Setting', idParam: 'key' };
    }
    if (request.path.includes('/auth/')) {
      return { entity: 'Auth', idParam: 'id' };
    }
    if (request.path.includes('/me/claim')) {
      return { entity: 'Claim', idParam: 'id' };
    }
    if (request.path.includes('/me/')) {
      const authReq = request as AuthenticatedRequest;
      const entity = authReq.user?.role === 'STAFF' ? 'Staff' : 'Student';
      return { entity, idParam: 'id' };
    }
    if (request.path.includes('/students')) {
      return { entity: 'Student', idParam: 'id' };
    }
    if (request.path.includes('/staff')) {
      return { entity: 'Staff', idParam: 'id' };
    }
    if (request.path.includes('/imports')) {
      return { entity: 'ImportJob', idParam: 'id' };
    }
    if (request.path.includes('/progression')) {
      return { entity: 'ProgressionRun', idParam: 'id' };
    }
    if (request.path.includes('/id-cards/print')) {
      return { entity: 'IdCardBatch', idParam: 'id' };
    }
    if (request.path.includes('/id-cards')) {
      return { entity: 'IdCard', idParam: 'id' };
    }

    const segment = request.path.split('/').filter(Boolean).slice(2, 3)[0] ?? 'Unknown';
    return { entity: segment, idParam: 'id' };
  }

  private async fetchBeforeSnapshot(
    info: { entity: string; idParam: string; listType?: string },
    request: AuthenticatedRequest,
  ): Promise<unknown> {
    const method = request.method.toUpperCase();
    let id = paramString(request, info.idParam);
    if (!id && request.path.includes('/me/') && !request.path.includes('/me/claim')) {
      id = request.user?.studentId ?? request.user?.staffId ?? undefined;
    }

    try {
      if (info.entity === 'Setting') {
        const rows = await this.prisma.setting.findMany({
          where: { key: { in: ['maxExtraYears', 'undoWindowDays'] } },
        });
        const map: Record<string, unknown> = {};
        for (const row of rows) map[row.key] = row.value;
        return map;
      }

      if (info.entity === 'ProgrammeEntryRule') {
        const programmeId = paramString(request, 'id');
        const entryModeId = paramString(request, 'entryModeId');
        if (programmeId && entryModeId) {
          return await this.prisma.programmeEntryRule.findUnique({
            where: { programmeId_entryModeId: { programmeId, entryModeId } },
          });
        }
        return null;
      }

      const postMutatesExisting =
        request.path.includes('/set-current') ||
        request.path.endsWith('/approve') ||
        request.path.endsWith('/return') ||
        request.path.endsWith('/deactivate') ||
        request.path.endsWith('/reactivate') ||
        request.path.endsWith('/submit') ||
        request.path.endsWith('/photo/confirm') ||
        request.path.endsWith('/hold-back') ||
        request.path.endsWith('/commit') ||
        request.path.endsWith('/undo') ||
        request.path.endsWith('/revoke') ||
        request.path.endsWith('/reissue');

      if (method === 'POST' && !postMutatesExisting) {
        return null;
      }

      if (!id) return null;

      switch (info.entity) {
        case 'Campus':
          return await this.prisma.campus.findUnique({ where: { id } });
        case 'Faculty':
        case 'Department':
        case 'OrgUnit':
          return await this.prisma.orgUnit.findUnique({ where: { id } });
        case 'Programme':
          return await this.prisma.programme.findUnique({ where: { id } });
        case 'Rank':
          return await this.prisma.rank.findUnique({ where: { id } });
        case 'StaffCategory':
          return await this.prisma.staffCategory.findUnique({ where: { id } });
        case 'EntryMode':
          return await this.prisma.entryMode.findUnique({ where: { id } });
        case 'AcademicSession':
          return await this.prisma.academicSession.findUnique({ where: { id } });
        case 'Student':
          return await this.prisma.student.findUnique({ where: { id } });
        case 'Staff':
          return await this.prisma.staff.findUnique({ where: { id } });
        case 'ImportJob':
          return await this.prisma.importJob.findUnique({ where: { id } });
        case 'ProgressionRun':
          return await this.prisma.progressionRun.findUnique({ where: { id } });
        case 'IdCard':
          return await this.prisma.idCard.findUnique({ where: { id } });
        default:
          return null;
      }
    } catch {
      return null;
    }
  }

  private resolveAfterSnapshot(responseBody: unknown, request: Request): unknown {
    if (responseBody !== undefined && responseBody !== null) {
      return responseBody;
    }
    return request.body ?? null;
  }

  private resolveEntityId(
    info: { entity: string; idParam: string },
    request: AuthenticatedRequest,
    responseBody: unknown,
  ): string | null {
    if (info.entity === 'Setting') {
      return 'progression';
    }
    if (responseBody && typeof responseBody === 'object' && 'id' in responseBody) {
      const idVal = (responseBody as { id?: unknown }).id;
      if (typeof idVal === 'string') return idVal;
    }
    const paramVal = paramString(request, info.idParam);
    if (paramVal && paramVal.length > 0) {
      return paramVal;
    }
    if (request.path.includes('/me/') && !request.path.includes('/me/claim')) {
      return request.user?.studentId ?? request.user?.staffId ?? request.user?.id ?? null;
    }
    return request.user?.id ?? extractNestedUserId(responseBody);
  }
}

function mapListTypeToEntity(type: string): string {
  switch (type) {
    case 'campuses':
      return 'Campus';
    case 'faculties':
    case 'departments':
      return 'OrgUnit';
    case 'programmes':
      return 'Programme';
    case 'ranks':
      return 'Rank';
    case 'staff-categories':
      return 'StaffCategory';
    case 'entry-modes':
      return 'EntryMode';
    case 'sessions':
      return 'AcademicSession';
    default:
      return type;
  }
}

function extractNestedUserId(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const user = (body as { user?: unknown }).user;
  if (user && typeof user === 'object' && 'id' in user) {
    const id = (user as { id?: unknown }).id;
    return typeof id === 'string' ? id : null;
  }
  return null;
}
