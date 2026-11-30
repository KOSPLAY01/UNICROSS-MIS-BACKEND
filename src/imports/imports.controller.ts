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
  Res,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProduces,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Response } from 'express';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import {
  ApiPaginatedResponse,
  ApiRoleOperation,
  ApiStandardErrors,
} from '../common/decorators/swagger.decorators';
import { PaginatedResult } from '../common/pagination/pagination.dto';
import { ImportStage, JobStatus, JobType, Role } from '../generated/prisma/client';
import {
  CreateImportDto,
  ImportCommitDto,
  ImportJobViewDto,
  ImportReportResponseDto,
  ImportRowsQueryDto,
  ImportRowViewDto,
  ImportUploadUrlDto,
  ImportUploadUrlResponseDto,
} from './dto/imports.dto';
import { ImportTemplateService } from './import-template.service';
import { ImportsService } from './imports.service';

export class ImportCommitJobResponseDto {
  @ApiProperty({ format: 'uuid' })
  jobId!: string;

  @ApiProperty({ format: 'uuid' })
  importJobId!: string;

  @ApiProperty({ enum: ImportStage })
  stage!: ImportStage;

  @ApiProperty({ enum: JobStatus })
  status!: JobStatus;

  @ApiProperty({ enum: JobType })
  type!: JobType;
}

@ApiTags('Imports')
@Controller('imports')
@Roles(Role.ADMIN)
@SkipThrottle()
export class ImportsController {
  constructor(
    private readonly importsService: ImportsService,
    private readonly templateService: ImportTemplateService,
  ) {}

  @Get('templates/:type')
  @ApiRoleOperation({
    summary: 'Download Excel import template (students or staff)',
    role: 'Admin',
  })
  @ApiProduces('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOkResponse({ description: 'Excel XLSX import template binary' })
  @ApiStandardErrors()
  async downloadTemplate(@Param('type') type: string, @Res() res: Response): Promise<void> {
    const { filename, buffer } = await this.templateService.generateTemplate(type);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Post('upload-url')
  @ApiRoleOperation({
    summary: 'Create a presigned upload URL for an XLSX or CSV import file',
    role: 'Admin',
  })
  @ApiCreatedResponse({ type: ImportUploadUrlResponseDto })
  @ApiStandardErrors()
  createUploadUrl(@Body() dto: ImportUploadUrlDto): Promise<ImportUploadUrlResponseDto> {
    return this.importsService.createUploadUrl(dto);
  }

  @Post()
  @ApiRoleOperation({
    summary: 'Start an asynchronous import parse and cleaning preview job',
    role: 'Admin',
  })
  @ApiCreatedResponse({ type: ImportJobViewDto })
  @ApiStandardErrors()
  createImport(
    @Body() dto: CreateImportDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ImportJobViewDto> {
    return this.importsService.createImportJob(dto, user.id);
  }

  @Get(':id')
  @ApiRoleOperation({
    summary: 'Get import job stage and row summary counts',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ImportJobViewDto })
  @ApiStandardErrors()
  getImport(@Param('id', ParseUUIDPipe) id: string): Promise<ImportJobViewDto> {
    return this.importsService.getImportJob(id);
  }

  @Get(':id/rows')
  @ApiRoleOperation({
    summary: 'List parsed import rows filtered by status',
    role: 'Admin',
  })
  @ApiPaginatedResponse(ImportRowViewDto)
  @ApiStandardErrors()
  listRows(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ImportRowsQueryDto,
  ): Promise<PaginatedResult<ImportRowViewDto>> {
    return this.importsService.listImportRows(id, query);
  }

  @Post(':id/commit')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Commit a previewed import job transactionally in batches',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ImportCommitJobResponseDto })
  @ApiStandardErrors()
  commitImport(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ImportCommitDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ImportCommitJobResponseDto> {
    return this.importsService.commitImportJob(id, dto, user.id);
  }

  @Get(':id/report')
  @ApiRoleOperation({
    summary: 'Get short-lived signed download URL for the commit report XLSX',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ImportReportResponseDto })
  @ApiStandardErrors()
  getReport(@Param('id', ParseUUIDPipe) id: string): Promise<ImportReportResponseDto> {
    return this.importsService.getReportUrl(id);
  }
}
