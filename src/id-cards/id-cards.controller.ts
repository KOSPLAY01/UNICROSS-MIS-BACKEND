import {
  Body,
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
import { Role } from '../generated/prisma/client';
import {
  AdminIdCardViewDto,
  IdCardBatchDownloadDto,
  IdCardBatchViewDto,
  IdCardListQueryDto,
  IdCardPdfResponseDto,
  PrintBatchDto,
  ReissueCardDto,
  RevokeCardDto,
} from './dto/id-cards.dto';
import { IdCardsService } from './id-cards.service';

@ApiTags('ID Cards')
@Controller('id-cards')
@Roles(Role.ADMIN)
@SkipThrottle()
export class IdCardsController {
  constructor(private readonly idCardsService: IdCardsService) {}

  @Get()
  @ApiRoleOperation({
    summary: 'List and filter issued ID cards',
    role: 'Admin',
  })
  @ApiPaginatedResponse(AdminIdCardViewDto)
  @ApiStandardErrors()
  listCards(@Query() query: IdCardListQueryDto): Promise<PaginatedResult<AdminIdCardViewDto>> {
    return this.idCardsService.listCards(query);
  }

  @Post('print')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Enqueue a bulk ID card PDF print batch (max 500 cards)',
    role: 'Admin',
  })
  @ApiOkResponse({ type: IdCardBatchViewDto })
  @ApiStandardErrors()
  startBatchPrint(
    @Body() dto: PrintBatchDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<IdCardBatchViewDto> {
    return this.idCardsService.startBatchPrint(dto, user.id);
  }

  @Get('batches/:id')
  @ApiRoleOperation({
    summary: 'Get ID card print batch status, progress, and skipped cards',
    role: 'Admin',
  })
  @ApiOkResponse({ type: IdCardBatchViewDto })
  @ApiStandardErrors()
  getBatch(@Param('id', ParseUUIDPipe) id: string): Promise<IdCardBatchViewDto> {
    return this.idCardsService.getBatchStatus(id);
  }

  @Get('batches/:id/download')
  @ApiRoleOperation({
    summary: 'Get short-lived signed download link for a finished card batch PDF',
    role: 'Admin',
  })
  @ApiOkResponse({ type: IdCardBatchDownloadDto })
  @ApiStandardErrors()
  downloadBatch(@Param('id', ParseUUIDPipe) id: string): Promise<IdCardBatchDownloadDto> {
    return this.idCardsService.getBatchDownloadUrl(id);
  }

  @Get(':id/pdf')
  @ApiRoleOperation({
    summary: 'Generate a single front-and-back printable ID card PDF link and log the print',
    role: 'Admin',
  })
  @ApiOkResponse({ type: IdCardPdfResponseDto })
  @ApiStandardErrors()
  getSinglePdf(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<IdCardPdfResponseDto> {
    return this.idCardsService.generateSingleCardPdf(id, user.id);
  }

  @Post(':id/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Revoke an active ID card with a reason',
    role: 'Admin',
  })
  @ApiOkResponse({ type: AdminIdCardViewDto })
  @ApiStandardErrors()
  revokeCard(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevokeCardDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AdminIdCardViewDto> {
    return this.idCardsService.revokeCard(id, dto, user.id);
  }

  @Post(':id/reissue')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Mark an existing ID card as REPLACED and issue a new card number and QR token',
    role: 'Admin',
  })
  @ApiOkResponse({ type: AdminIdCardViewDto })
  @ApiStandardErrors()
  reissueCard(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReissueCardDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AdminIdCardViewDto> {
    return this.idCardsService.reissueCard(id, dto, user.id);
  }
}
