import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { ApiRoleOperation, ApiStandardErrors } from '../common/decorators/swagger.decorators';
import { Role } from '../generated/prisma/client';
import { DashboardService } from './dashboard.service';
import { DashboardSummaryDto } from './dto/dashboard.dto';

@ApiTags('Dashboard')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('summary')
  @Roles(Role.ADMIN)
  @ApiRoleOperation({
    summary: 'Get aggregated dashboard counts for students, staff, and ID cards',
    role: 'Admin',
  })
  @ApiOkResponse({ type: DashboardSummaryDto })
  @ApiStandardErrors()
  getSummary(): Promise<DashboardSummaryDto> {
    return this.dashboardService.getSummary();
  }
}
