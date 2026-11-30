import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/pagination/pagination.dto';
import { JobStatus, JobType, RecordStatus, Sex, StaffType } from '../../generated/prisma/client';

export const ALLOWED_PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_PHOTO_SIZE_BYTES = 2 * 1024 * 1024;

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const parseOptionalBool = ({
  value,
  obj,
  key,
}: {
  value: unknown;
  obj?: Record<string, unknown>;
  key?: string;
}) => {
  const raw = obj && key && key in obj ? obj[key] : value;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const v = raw.trim().toLowerCase();
    if (v === 'true' || v === '1') return true;
    if (v === 'false' || v === '0') return false;
  }
  return value;
};

export class PhotoUploadUrlDto {
  @ApiProperty({ enum: ALLOWED_PHOTO_CONTENT_TYPES, example: 'image/jpeg' })
  @IsIn(ALLOWED_PHOTO_CONTENT_TYPES)
  contentType!: (typeof ALLOWED_PHOTO_CONTENT_TYPES)[number];

  @ApiProperty({ example: 350000, maximum: MAX_PHOTO_SIZE_BYTES, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PHOTO_SIZE_BYTES)
  sizeBytes!: number;
}

export class PhotoUploadUrlResponseDto {
  @ApiProperty({ example: 'https://bucket.example.com/...' })
  uploadUrl!: string;

  @ApiProperty({ example: 'tmp/photos/STUDENT/uuid/abc.bin' })
  key!: string;

  @ApiProperty({ example: 300 })
  expiresInSeconds!: number;
}

export class PhotoConfirmDto {
  @ApiProperty({ example: 'tmp/photos/STUDENT/uuid/abc.bin' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  key!: string;
}

export class PhotoConfirmResponseDto {
  @ApiProperty({ example: 'photos/STUDENT/uuid/clean.jpg' })
  photoKey!: string;

  @ApiProperty({ example: 'https://bucket.example.com/...' })
  photoUrl!: string;
}

export class ClaimRequestDto {
  @ApiProperty({ example: 'UNI/CSC/2023/100' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  idNumber!: string;
}

export class ClaimVerifyDto {
  @ApiProperty({ example: 'UNI/CSC/2023/100' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  idNumber!: string;

  @ApiProperty({ example: '482910' })
  @Transform(trimString)
  @IsString()
  @Length(6, 6)
  @Matches(/^\d{6}$/, { message: 'code must be a 6-digit number' })
  code!: string;
}

export class UpdateRecordStatusDto {
  @ApiProperty({ enum: [RecordStatus.INACTIVE, RecordStatus.APPROVED] })
  @IsIn([RecordStatus.INACTIVE, RecordStatus.APPROVED])
  status!: 'INACTIVE' | 'APPROVED';

  @ApiPropertyOptional({ example: 'Left the university' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class ReturnRecordDto {
  @ApiProperty({ example: 'Passport photo background is too dark; please re-upload.' })
  @Transform(trimString)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class BulkApproveDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('4', { each: true })
  ids!: string[];
}

export class BulkApproveItemResultDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['APPROVED', 'SKIPPED', 'NOT_FOUND'] })
  status!: 'APPROVED' | 'SKIPPED' | 'NOT_FOUND';

  @ApiPropertyOptional()
  message?: string;
}

export class BulkApproveResponseDto {
  @ApiProperty({ type: [BulkApproveItemResultDto] })
  results!: BulkApproveItemResultDto[];

  @ApiProperty({ example: 2 })
  approvedCount!: number;
}

export class StudentListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Search name, matricNumber, or phone' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  facultyId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  programmeId?: string;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(900)
  level?: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  entrySessionId?: string;

  @ApiPropertyOptional({ description: 'EntryMode UUID or code (UTME / DIRECT_ENTRY)' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  entryMode?: string;

  @ApiPropertyOptional({ enum: Sex })
  @IsOptional()
  @IsEnum(Sex)
  sex?: Sex;

  @ApiPropertyOptional({ description: 'State UUID, code, or name' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  state?: string;

  @ApiPropertyOptional({ enum: RecordStatus })
  @IsOptional()
  @IsEnum(RecordStatus)
  status?: RecordStatus;

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(parseOptionalBool)
  @IsBoolean()
  extraYear?: boolean;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'When true, matches students with extraYears > maxExtraYears setting',
  })
  @IsOptional()
  @Transform(parseOptionalBool)
  @IsBoolean()
  exceedsMax?: boolean;

  @ApiPropertyOptional({
    enum: ['createdAt', 'matricNumber', 'firstName', 'lastName', 'level', 'status'],
    default: 'createdAt',
  })
  @IsOptional()
  @IsIn(['createdAt', 'matricNumber', 'firstName', 'lastName', 'level', 'status'])
  sortBy?: 'createdAt' | 'matricNumber' | 'firstName' | 'lastName' | 'level' | 'status';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

export class StaffListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Search name, computerNumber, or phone' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  facultyId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional({ enum: StaffType })
  @IsOptional()
  @IsEnum(StaffType)
  staffType?: StaffType;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  rankId?: string;

  @ApiPropertyOptional({ description: 'StaffCategory UUID, code, or name' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  category?: string;

  @ApiPropertyOptional({ enum: Sex })
  @IsOptional()
  @IsEnum(Sex)
  sex?: Sex;

  @ApiPropertyOptional({ description: 'State UUID, code, or name' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  state?: string;

  @ApiPropertyOptional({ enum: RecordStatus })
  @IsOptional()
  @IsEnum(RecordStatus)
  status?: RecordStatus;

  @ApiPropertyOptional({
    enum: ['createdAt', 'computerNumber', 'firstName', 'surname', 'status'],
    default: 'createdAt',
  })
  @IsOptional()
  @IsIn(['createdAt', 'computerNumber', 'firstName', 'surname', 'status'])
  sortBy?: 'createdAt' | 'computerNumber' | 'firstName' | 'surname' | 'status';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

export class ExportJobResponseDto {
  @ApiProperty({ format: 'uuid' })
  jobId!: string;

  @ApiProperty({ enum: JobStatus })
  status!: JobStatus;

  @ApiProperty({ enum: JobType })
  type!: JobType;
}

export class JobStatusResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: JobType })
  type!: JobType;

  @ApiProperty({ enum: JobStatus })
  status!: JobStatus;

  @ApiProperty({ example: 100 })
  totalCount!: number;

  @ApiProperty({ example: 100 })
  processedCount!: number;

  @ApiProperty({ example: 0 })
  failedCount!: number;

  @ApiPropertyOptional({ nullable: true })
  error!: string | null;

  @ApiPropertyOptional({ nullable: true })
  downloadUrl!: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class StudentGuardianViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({ nullable: true })
  title!: string | null;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  phone!: string;

  @ApiProperty()
  address!: string;

  @ApiProperty()
  relationship!: string;
}

export class StaffQualificationViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({ nullable: true })
  degree!: string | null;

  @ApiPropertyOptional({ nullable: true })
  field!: string | null;

  @ApiPropertyOptional({ nullable: true })
  institution!: string | null;

  @ApiPropertyOptional({ nullable: true })
  year!: number | null;

  @ApiPropertyOptional({ nullable: true })
  rawText!: string | null;
}

export class StudentRecordViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: RecordStatus })
  status!: RecordStatus;

  @ApiPropertyOptional({ nullable: true })
  matricNumber!: string | null;

  @ApiPropertyOptional({ nullable: true })
  jambRegNo!: string | null;

  @ApiPropertyOptional({ nullable: true })
  firstName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  middleName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  lastName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone!: string | null;

  @ApiPropertyOptional({ nullable: true })
  email!: string | null;

  @ApiPropertyOptional({ nullable: true })
  address!: string | null;

  @ApiPropertyOptional({ enum: Sex, nullable: true })
  sex!: Sex | null;

  @ApiPropertyOptional({ nullable: true })
  maritalStatus!: string | null;

  @ApiPropertyOptional({ nullable: true })
  bloodGroup!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  campusId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  programmeId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  entryModeId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  entrySessionId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  level!: number | null;

  @ApiProperty()
  holdBack!: boolean;

  @ApiProperty()
  extraYears!: number;

  @ApiProperty()
  deferredYears!: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  stateId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  lgaId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  photoKey!: string | null;

  @ApiPropertyOptional({ nullable: true })
  photoUrl!: string | null;

  @ApiPropertyOptional({ nullable: true })
  returnReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  statusReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  submittedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  approvedAt!: Date | null;

  @ApiProperty({ type: [StudentGuardianViewDto] })
  guardians!: StudentGuardianViewDto[];

  @ApiPropertyOptional({ nullable: true })
  campus?: { id: string; name: string } | null;

  @ApiPropertyOptional({ nullable: true })
  programme?: {
    id: string;
    name: string;
    department: {
      id: string;
      name: string;
      parent: { id: string; name: string } | null;
    };
  } | null;

  @ApiPropertyOptional({ nullable: true })
  entryMode?: { id: string; code: string; name: string } | null;

  @ApiPropertyOptional({ nullable: true })
  entrySession?: { id: string; label: string; startYear: number } | null;

  @ApiPropertyOptional({ nullable: true })
  state?: { id: string; name: string; code: string } | null;

  @ApiPropertyOptional({ nullable: true })
  lga?: { id: string; name: string } | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class StaffRecordViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: RecordStatus })
  status!: RecordStatus;

  @ApiPropertyOptional({ nullable: true })
  computerNumber!: string | null;

  @ApiPropertyOptional({ nullable: true })
  firstName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  otherNames!: string | null;

  @ApiPropertyOptional({ nullable: true })
  surname!: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone!: string | null;

  @ApiPropertyOptional({ nullable: true })
  email!: string | null;

  @ApiPropertyOptional({ enum: Sex, nullable: true })
  sex!: Sex | null;

  @ApiPropertyOptional({ nullable: true })
  bloodGroup!: string | null;

  @ApiPropertyOptional({ nullable: true })
  dateOfBirth!: string | null;

  @ApiPropertyOptional({ enum: StaffType, nullable: true })
  staffType!: StaffType | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  categoryId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  campusId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  orgUnitId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  rankId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  salaryStructure!: string | null;

  @ApiPropertyOptional({ nullable: true })
  gradeLevel!: string | null;

  @ApiPropertyOptional({ nullable: true })
  firstAppointmentDate!: string | null;

  @ApiPropertyOptional({ nullable: true })
  confirmationDate!: string | null;

  @ApiPropertyOptional({ nullable: true })
  presentRankDate!: string | null;

  @ApiPropertyOptional({ nullable: true })
  areaOfSpecialization!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  stateId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  lgaId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  photoKey!: string | null;

  @ApiPropertyOptional({ nullable: true })
  photoUrl!: string | null;

  @ApiPropertyOptional({ nullable: true })
  returnReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  statusReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  submittedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  approvedAt!: Date | null;

  @ApiProperty({ type: [StaffQualificationViewDto] })
  qualifications!: StaffQualificationViewDto[];

  @ApiPropertyOptional({ nullable: true })
  campus?: { id: string; name: string } | null;

  @ApiPropertyOptional({ nullable: true })
  category?: { id: string; name: string; code: string | null } | null;

  @ApiPropertyOptional({ nullable: true })
  orgUnit?: {
    id: string;
    name: string;
    type: string;
    parent: { id: string; name: string } | null;
  } | null;

  @ApiPropertyOptional({ nullable: true })
  rank?: {
    id: string;
    name: string;
    track: string;
    salaryStructure: string;
    gradeLevel: string;
  } | null;

  @ApiPropertyOptional({ nullable: true })
  state?: { id: string; name: string; code: string } | null;

  @ApiPropertyOptional({ nullable: true })
  lga?: { id: string; name: string } | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class MyProfileResponseDto {
  @ApiProperty({ enum: ['STUDENT', 'STAFF'] })
  type!: 'STUDENT' | 'STAFF';

  @ApiPropertyOptional({ type: StudentRecordViewDto })
  student?: StudentRecordViewDto;

  @ApiPropertyOptional({ type: StaffRecordViewDto })
  staff?: StaffRecordViewDto;
}
