import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import {
  ApiPaginatedResponse,
  ApiRoleOperation,
  ApiStandardErrors,
} from '../common/decorators/swagger.decorators';
import { PaginatedResult } from '../common/pagination/pagination.dto';
import { ProgressionTrigger, Role } from '../generated/prisma/client';
import {
  ProgressionPreviewResponseDto,
  ProgressionRunsQueryDto,
  ProgressionRunViewDto,
  ProgressionUndoResponseDto,
} from './dto/progression.dto';
import { ProgressionService } from './progression.service';

@ApiTags('Progression')
@Controller('progression')
@Roles(Role.ADMIN)
@SkipThrottle()
export class ProgressionController {
  constructor(private readonly progressionService: ProgressionService) {}

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Dry-run automatic level progression for the current academic session',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ProgressionPreviewResponseDto })
  @ApiStandardErrors()
  preview(): Promise<ProgressionPreviewResponseDto> {
    return this.progressionService.previewCurrentSession();
  }

  @Get('runs')
  @ApiRoleOperation({
    summary: 'List historical and current yearly progression runs',
    role: 'Admin',
  })
  @ApiPaginatedResponse(ProgressionRunViewDto)
  @ApiStandardErrors()
  listRuns(
    @Query() query: ProgressionRunsQueryDto,
  ): Promise<PaginatedResult<ProgressionRunViewDto>> {
    return this.progressionService.listRuns(query);
  }

  @Post('runs')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Execute yearly progression immediately for the current session',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ProgressionRunViewDto })
  @ApiStandardErrors()
  async runNow(@CurrentUser() user: AuthenticatedUser): Promise<ProgressionRunViewDto> {
    const res = await this.progressionService.runCurrentSession({
      trigger: ProgressionTrigger.USER,
      triggeredById: user.id,
      fromScheduler: false,
    });
    return res.run!;
  }

  @Post('runs/:id/undo')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Undo a completed progression run within the undo window',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ProgressionUndoResponseDto })
  @ApiStandardErrors()
  undoRun(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ProgressionUndoResponseDto> {
    return this.progressionService.undoRun(id, user.id);
  }
}
