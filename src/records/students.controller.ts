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
import { CreateStudentDto, UpdateStudentDto } from './dto/profile-inputs.dto';
import {
  BulkApproveDto,
  BulkApproveResponseDto,
  ExportJobResponseDto,
  PhotoConfirmDto,
  PhotoConfirmResponseDto,
  PhotoUploadUrlDto,
  PhotoUploadUrlResponseDto,
  ReturnRecordDto,
  StudentListQueryDto,
  StudentRecordViewDto,
  UpdateRecordStatusDto,
} from './dto/records-actions.dto';

@ApiTags('Students')
@Controller('students')
@Roles(Role.ADMIN)
@SkipThrottle()
export class StudentsController {
  constructor(private readonly adminRecords: AdminRecordsService) {}

  @Get()
  @ApiRoleOperation({
    summary: 'List and filter student records',
    role: 'Admin',
  })
  @ApiPaginatedResponse(StudentRecordViewDto)
  @ApiStandardErrors()
  list(@Query() query: StudentListQueryDto): Promise<PaginatedResult<StudentRecordViewDto>> {
    return this.adminRecords.listStudents(query);
  }

  @Get('export')
  @ApiRoleOperation({
    summary: 'Enqueue a streaming XLSX export of filtered students',
    role: 'Admin',
  })
  @ApiOkResponse({ type: ExportJobResponseDto })
  @ApiStandardErrors()
  exportStudents(
    @Query() query: StudentListQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ExportJobResponseDto> {
    return this.adminRecords.enqueueExportJob('STUDENTS', query, user.id);
  }

  @Post()
  @ApiRoleOperation({
    summary: 'Create an APPROVED student record manually',
    role: 'Admin',
  })
  @ApiCreatedResponse({ type: StudentRecordViewDto })
  @ApiStandardErrors()
  create(
    @Body() dto: CreateStudentDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<StudentRecordViewDto> {
    return this.adminRecords.createStudent(dto, user.id);
  }

  @Post('bulk-approve')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Approve multiple PENDING student records in one call',
    role: 'Admin',
  })
  @ApiOkResponse({ type: BulkApproveResponseDto })
  @ApiStandardErrors()
  bulkApprove(
    @Body() dto: BulkApproveDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BulkApproveResponseDto> {
    return this.adminRecords.bulkApproveStudents(dto.ids, user.id);
  }

  @Get(':id')
  @ApiRoleOperation({
    summary: 'Get a single student record with guardians and signed photo URL',
    role: 'Admin',
  })
  @ApiOkResponse({ type: StudentRecordViewDto })
  @ApiStandardErrors()
  getOne(@Param('id', ParseUUIDPipe) id: string): Promise<StudentRecordViewDto> {
    return this.adminRecords.getStudent(id);
  }

  @Patch(':id')
  @ApiRoleOperation({
    summary: 'Update a student record',
    role: 'Admin',
  })
  @ApiOkResponse({ type: StudentRecordViewDto })
  @ApiStandardErrors()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStudentDto,
  ): Promise<StudentRecordViewDto> {
    return this.adminRecords.updateStudent(id, dto);
  }

  @Patch(':id/status')
  @ApiRoleOperation({
    summary: 'Deactivate (INACTIVE) or reactivate (APPROVED) a student record',
    role: 'Admin',
  })
  @ApiOkResponse({ type: StudentRecordViewDto })
  @ApiStandardErrors()
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRecordStatusDto,
  ): Promise<StudentRecordViewDto> {
    return this.adminRecords.updateStudentStatus(id, dto);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Approve a PENDING student record',
    role: 'Admin',
  })
  @ApiOkResponse({ type: StudentRecordViewDto })
  @ApiStandardErrors()
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<StudentRecordViewDto> {
    return this.adminRecords.approveStudent(id, user.id);
  }

  @Post(':id/return')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Return a PENDING student record with a reason',
    role: 'Admin',
  })
  @ApiOkResponse({ type: StudentRecordViewDto })
  @ApiStandardErrors()
  returnRecord(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReturnRecordDto,
  ): Promise<StudentRecordViewDto> {
    return this.adminRecords.returnStudent(id, dto);
  }

  @Post(':id/photo/upload-url')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Issue a presigned photo upload URL for a student (Admin)',
    role: 'Admin',
  })
  @ApiOkResponse({ type: PhotoUploadUrlResponseDto })
  @ApiStandardErrors()
  issuePhotoUploadUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PhotoUploadUrlDto,
  ): Promise<PhotoUploadUrlResponseDto> {
    return this.adminRecords.issueAdminPhotoUploadUrl(HolderType.STUDENT, id, dto);
  }

  @Post(':id/photo/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Confirm and process an uploaded student photo (Admin)',
    role: 'Admin',
  })
  @ApiOkResponse({ type: PhotoConfirmResponseDto })
  @ApiStandardErrors()
  confirmPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PhotoConfirmDto,
  ): Promise<PhotoConfirmResponseDto> {
    return this.adminRecords.confirmAdminPhotoUpload(HolderType.STUDENT, id, dto);
  }
}
