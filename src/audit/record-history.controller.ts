import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiParam, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import {
  ApiPaginatedResponse,
  ApiRoleOperation,
  ApiStandardErrors,
} from '../common/decorators/swagger.decorators';
import { PaginatedResult } from '../common/pagination/pagination.dto';
import { Role } from '../generated/prisma/client';
import { AuditService } from './audit.service';
import { AuditLogItemDto, RecordHistoryQueryDto } from './dto/audit-log.dto';

@ApiTags('Audit')
@Controller('records')
export class RecordHistoryController {
  constructor(private readonly auditService: AuditService) {}

  @Get(':entity/:id/history')
  @Roles(Role.ADMIN)
  @ApiParam({
    name: 'entity',
    example: 'student',
    description:
      'Record entity type (student, staff, id-card, campus, org-unit, programme, rank, staff-category, entry-mode, session, import, progression, batch, setting)',
  })
  @ApiParam({
    name: 'id',
    example: '7b57d7d9-9b4a-4e28-8f0b-1d2c3e4f5a6b',
  })
  @ApiRoleOperation({
    summary: 'Get chronological audit change history for a single record',
    role: 'Admin',
  })
  @ApiPaginatedResponse(AuditLogItemDto)
  @ApiStandardErrors()
  getHistory(
    @Param('entity') entity: string,
    @Param('id') id: string,
    @Query() query: RecordHistoryQueryDto,
  ): Promise<PaginatedResult<AuditLogItemDto>> {
    return this.auditService.getRecordHistory(entity, id, query);
  }
}
