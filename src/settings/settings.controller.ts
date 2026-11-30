import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ApiRoleOperation, ApiStandardErrors } from '../common/decorators/swagger.decorators';
import { Role } from '../generated/prisma/client';
import { ProgressionSettingsDto } from './dto/settings.dto';
import { SettingsService } from './settings.service';

@ApiTags('Settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get('progression')
  @Roles(Role.ADMIN)
  @ApiRoleOperation({
    summary: 'Get progression settings (maxExtraYears and undoWindowDays)',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ProgressionSettingsDto })
  @ApiStandardErrors()
  getProgressionSettings(): Promise<ProgressionSettingsDto> {
    return this.settingsService.getProgressionSettings();
  }

  @Put('progression')
  @Roles(Role.ADMIN)
  @ApiRoleOperation({
    summary: 'Update progression settings',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ProgressionSettingsDto })
  @ApiStandardErrors()
  updateProgressionSettings(
    @Body() dto: ProgressionSettingsDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProgressionSettingsDto> {
    return this.settingsService.updateProgressionSettings(dto, user.id);
  }
}
