import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import {
  ApiPaginatedResponse,
  ApiRoleOperation,
  ApiStandardErrors,
} from '../common/decorators/swagger.decorators';
import { PaginatedResult } from '../common/pagination/pagination.dto';
import { Role } from '../generated/prisma/client';
import { AuditService } from './audit.service';
import { AuditLogItemDto, AuditLogsQueryDto } from './dto/audit-log.dto';

@ApiTags('Audit')
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @Roles(Role.ADMIN)
  @ApiRoleOperation({
    summary: 'List audit log entries with filters',
    role: 'Admin',
  })
  @ApiPaginatedResponse(AuditLogItemDto)
  @ApiStandardErrors()
  findAll(@Query() query: AuditLogsQueryDto): Promise<PaginatedResult<AuditLogItemDto>> {
    return this.auditService.findAll(query);
  }
}
