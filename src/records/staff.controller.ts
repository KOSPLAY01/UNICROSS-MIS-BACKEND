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
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import {
  ApiPaginatedResponse,
  ApiRoleOperation,
  ApiStandardErrors,
} from '../common/decorators/swagger.decorators';
import { PaginatedResult } from '../common/pagination/pagination.dto';
import { HolderType, Role } from '../generated/prisma/client';
import { AdminRecordsService } from './admin-records.service';
import { CreateStaffDto, UpdateStaffDto } from './dto/profile-inputs.dto';
import {
  BulkApproveDto,
  BulkApproveResponseDto,
  ExportJobResponseDto,
  PhotoConfirmDto,
  PhotoConfirmResponseDto,
  PhotoUploadUrlDto,
  PhotoUploadUrlResponseDto,
  ReturnRecordDto,
  StaffListQueryDto,
  StaffRecordViewDto,
  UpdateRecordStatusDto,
} from './dto/records-actions.dto';

@ApiTags('Staff')
@Controller('staff')
@Roles(Role.ADMIN)
@SkipThrottle()
export class StaffController {
  constructor(private readonly adminRecords: AdminRecordsService) {}

  @Get()
  @ApiRoleOperation({
    summary: 'List and filter staff records',
    role: 'Admin',
  })
  @ApiPaginatedResponse(StaffRecordViewDto)
  @ApiStandardErrors()
  list(@Query() query: StaffListQueryDto): Promise<PaginatedResult<StaffRecordViewDto>> {
    return this.adminRecords.listStaff(query);
  }

  @Get('export')
  @ApiRoleOperation({
    summary: 'Enqueue a streaming XLSX export of filtered staff',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ExportJobResponseDto })
  @ApiStandardErrors()
  exportStaff(
    @Query() query: StaffListQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ExportJobResponseDto> {
    return this.adminRecords.enqueueExportJob('STAFF', query, user.id);
  }

  @Post()
  @ApiRoleOperation({
    summary: 'Create an APPROVED staff record manually',
    role: 'Admin',
  })
  @ApiCreatedResponse({ type: StaffRecordViewDto })
  @ApiStandardErrors()
  create(
    @Body() dto: CreateStaffDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<StaffRecordViewDto> {
    return this.adminRecords.createStaff(dto, user.id);
  }

  @Post('bulk-approve')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Approve multiple PENDING staff records in one call',
    role: 'Admin',
  })
  @ApiOkResponse({ type: BulkApproveResponseDto })
  @ApiStandardErrors()
  bulkApprove(
    @Body() dto: BulkApproveDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BulkApproveResponseDto> {
    return this.adminRecords.bulkApproveStaff(dto.ids, user.id);
  }

  @Get(':id')
  @ApiRoleOperation({
    summary: 'Get a single staff record with qualifications and signed photo URL',
    role: 'Admin',
  })
  @ApiOkResponse({ type: StaffRecordViewDto })
  @ApiStandardErrors()
  getOne(@Param('id', ParseUUIDPipe) id: string): Promise<StaffRecordViewDto> {
    return this.adminRecords.getStaff(id);
  }

  @Patch(':id')
  @ApiRoleOperation({
    summary: 'Update a staff record',
    role: 'Admin',
  })
  @ApiOkResponse({ type: StaffRecordViewDto })
  @ApiStandardErrors()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStaffDto,
  ): Promise<StaffRecordViewDto> {
    return this.adminRecords.updateStaff(id, dto);
  }

  @Patch(':id/status')
  @ApiRoleOperation({
    summary: 'Deactivate (INACTIVE) or reactivate (APPROVED) a staff record',
    role: 'Admin',
  })
  @ApiOkResponse({ type: StaffRecordViewDto })
  @ApiStandardErrors()
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRecordStatusDto,
  ): Promise<StaffRecordViewDto> {
    return this.adminRecords.updateStaffStatus(id, dto);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Approve a PENDING staff record',
    role: 'Admin',
  })
  @ApiOkResponse({ type: StaffRecordViewDto })
  @ApiStandardErrors()
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<StaffRecordViewDto> {
    return this.adminRecords.approveStaff(id, user.id);
  }

  @Post(':id/return')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Return a PENDING staff record with a reason',
    role: 'Admin',
  })
  @ApiOkResponse({ type: StaffRecordViewDto })
  @ApiStandardErrors()
  returnRecord(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReturnRecordDto,
  ): Promise<StaffRecordViewDto> {
    return this.adminRecords.returnStaff(id, dto);
  }

  @Post(':id/photo/upload-url')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Issue a presigned photo upload URL for a staff member (Admin)',
    role: 'Admin',
  })
  @ApiOkResponse({ type: PhotoUploadUrlResponseDto })
  @ApiStandardErrors()
  issuePhotoUploadUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PhotoUploadUrlDto,
  ): Promise<PhotoUploadUrlResponseDto> {
    return this.adminRecords.issueAdminPhotoUploadUrl(HolderType.STAFF, id, dto);
  }

  @Post(':id/photo/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Confirm and process an uploaded staff photo (Admin)',
    role: 'Admin',
  })
  @ApiOkResponse({ type: PhotoConfirmResponseDto })
  @ApiStandardErrors()
  confirmPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PhotoConfirmDto,
  ): Promise<PhotoConfirmResponseDto> {
    return this.adminRecords.confirmAdminPhotoUpload(HolderType.STAFF, id, dto);
  }
}
