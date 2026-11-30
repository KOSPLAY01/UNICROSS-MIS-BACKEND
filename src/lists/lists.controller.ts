import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiParam, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import {
  ApiPaginatedResponse,
  ApiRoleOperation,
  ApiStandardErrors,
} from '../common/decorators/swagger.decorators';
import { PaginatedResult } from '../common/pagination/pagination.dto';
import { Role } from '../generated/prisma/client';
import {
  CreateRankAliasDto,
  LIST_TYPES,
  ListItemDto,
  ListQueryDto,
  ProgrammeEntryRuleDto,
  RankAliasDto,
  UpsertEntryRuleDto,
  UpsertListItemDto,
} from './dto/lists.dto';
import { ListsService } from './lists.service';

@ApiTags('Lists')
@Controller()
export class ListsController {
  constructor(private readonly listsService: ListsService) {}

  @Get('lists/:type')
  @ApiRoleOperation({
    summary: 'List reference items by type',
    role: 'Any',
  })
  @ApiParam({ name: 'type', enum: LIST_TYPES })
  @ApiPaginatedResponse(ListItemDto)
  @ApiStandardErrors()
  findAll(
    @Param('type') type: string,
    @Query() query: ListQueryDto,
  ): Promise<PaginatedResult<ListItemDto>> {
    return this.listsService.findAll(type, query);
  }

  @Post('lists/:type')
  @Roles(Role.ADMIN)
  @ApiRoleOperation({
    summary: 'Create a reference list item',
    role: 'Admin',
  })
  @ApiParam({ name: 'type', enum: LIST_TYPES })
  @ApiCreatedResponse({ type: ListItemDto })
  @ApiStandardErrors()
  create(@Param('type') type: string, @Body() dto: UpsertListItemDto): Promise<ListItemDto> {
    return this.listsService.create(type, dto);
  }

  @Patch('lists/:type/:id')
  @Roles(Role.ADMIN)
  @ApiRoleOperation({
    summary: 'Update or soft-retire a reference list item',
    role: 'Admin',
  })
  @ApiParam({ name: 'type', enum: LIST_TYPES })
  @ApiOkResponse({ type: ListItemDto })
  @ApiStandardErrors()
  update(
    @Param('type') type: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertListItemDto,
  ): Promise<ListItemDto> {
    return this.listsService.update(type, id, dto);
  }

  @Get('programmes/:id/entry-rules')
  @ApiRoleOperation({
    summary: 'Get entry rules for a programme',
    role: 'Any',
  })
  @ApiOkResponse({ type: [ProgrammeEntryRuleDto] })
  @ApiStandardErrors()
  getEntryRules(@Param('id', ParseUUIDPipe) id: string): Promise<ProgrammeEntryRuleDto[]> {
    return this.listsService.getProgrammeEntryRules(id);
  }

  @Put('programmes/:id/entry-rules/:entryModeId')
  @Roles(Role.ADMIN)
  @ApiRoleOperation({
    summary: 'Create or update a programme entry rule',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ProgrammeEntryRuleDto })
  @ApiStandardErrors()
  upsertEntryRule(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('entryModeId', ParseUUIDPipe) entryModeId: string,
    @Body() dto: UpsertEntryRuleDto,
  ): Promise<ProgrammeEntryRuleDto> {
    return this.listsService.upsertProgrammeEntryRule(id, entryModeId, dto);
  }

  @Post('sessions/:id/set-current')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Set an academic session as the single current session',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ListItemDto })
  @ApiStandardErrors()
  setCurrentSession(@Param('id', ParseUUIDPipe) id: string): Promise<ListItemDto> {
    return this.listsService.setCurrentSession(id);
  }

  @Get('ranks/:id/aliases')
  @Roles(Role.ADMIN)
  @ApiRoleOperation({
    summary: 'List spelling aliases for a rank',
    role: 'Admin',
  })
  @ApiOkResponse({ type: [RankAliasDto] })
  @ApiStandardErrors()
  getRankAliases(@Param('id', ParseUUIDPipe) id: string): Promise<RankAliasDto[]> {
    return this.listsService.getRankAliases(id);
  }

  @Post('ranks/:id/aliases')
  @Roles(Role.ADMIN)
  @ApiRoleOperation({
    summary: 'Add a unique case-insensitive alias for a rank',
    role: 'Admin',
  })
  @ApiCreatedResponse({ type: RankAliasDto })
  @ApiStandardErrors()
  createRankAlias(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRankAliasDto,
  ): Promise<RankAliasDto> {
    return this.listsService.createRankAlias(id, dto);
  }
}
