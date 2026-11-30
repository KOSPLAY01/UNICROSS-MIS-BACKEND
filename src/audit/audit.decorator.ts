import { SetMetadata } from '@nestjs/common';

export const SKIP_AUDIT_KEY = 'skipAudit';
export const AUDIT_CONFIG_KEY = 'auditConfig';

export interface AuditRouteConfig {
  entity: string;
  idParam?: string;
}

export const SkipAudit = () => SetMetadata(SKIP_AUDIT_KEY, true);
export const AuditEntity = (entity: string, idParam = 'id') =>
  SetMetadata(AUDIT_CONFIG_KEY, { entity, idParam } satisfies AuditRouteConfig);
