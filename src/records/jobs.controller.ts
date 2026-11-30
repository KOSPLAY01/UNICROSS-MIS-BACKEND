import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ApiRoleOperation, ApiStandardErrors } from '../common/decorators/swagger.decorators';
import { Role } from '../generated/prisma/client';
import { AdminRecordsService } from './admin-records.service';
import { JobStatusResponseDto } from './dto/records-actions.dto';

@ApiTags('Jobs')
@Controller('jobs')
@Roles(Role.ADMIN, Role.STUDENT, Role.STAFF)
@SkipThrottle()
export class JobsController {
  constructor(private readonly adminRecords: AdminRecordsService) {}

  @Get(':id')
  @ApiRoleOperation({
    summary: 'Get background job progress and signed download URL',
    role: 'Any',
    description: 'Admins can view any job; other users can view only jobs they created.',
  })
  @ApiOkResponse({ type: JobStatusResponseDto })
  @ApiStandardErrors()
  getJobStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<JobStatusResponseDto> {
    return this.adminRecords.getJobStatus(id, user);
  }
}
