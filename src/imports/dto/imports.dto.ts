import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/pagination/pagination.dto';
import {
  DuplicatePolicy,
  ImportRowStatus,
  ImportStage,
  ImportType,
  JobStatus,
} from '../../generated/prisma/client';

export const ALLOWED_IMPORT_CONTENT_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'application/csv',
  'text/plain',
] as const;

export const MAX_IMPORT_SIZE_BYTES = 10 * 1024 * 1024;

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ImportUploadUrlDto {
  @ApiProperty({ enum: ALLOWED_IMPORT_CONTENT_TYPES, example: ALLOWED_IMPORT_CONTENT_TYPES[0] })
  @IsIn(ALLOWED_IMPORT_CONTENT_TYPES)
  contentType!: (typeof ALLOWED_IMPORT_CONTENT_TYPES)[number];

  @ApiProperty({ example: 150000, minimum: 1, maximum: MAX_IMPORT_SIZE_BYTES })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_IMPORT_SIZE_BYTES)
  sizeBytes!: number;

  @ApiPropertyOptional({ enum: ['xlsx', 'csv'], example: 'xlsx' })
  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  extension?: 'xlsx' | 'csv';
}

export class ImportUploadUrlResponseDto {
  @ApiProperty({ example: 'https://bucket.example.com/...' })
  uploadUrl!: string;

  @ApiProperty({ example: 'tmp/imports/abc123.xlsx' })
  key!: string;

  @ApiProperty({ example: 300 })
  expiresInSeconds!: number;
}

export class CreateImportDto {
  @ApiProperty({ example: 'tmp/imports/abc123.xlsx' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  fileKey!: string;

  @ApiProperty({ enum: ImportType, example: ImportType.STUDENTS })
  @IsEnum(ImportType)
  type!: ImportType;

  @ApiProperty({ enum: DuplicatePolicy, default: DuplicatePolicy.SKIP })
  @IsEnum(DuplicatePolicy)
  duplicatePolicy!: DuplicatePolicy;
}

export class ImportCommitDto {
  @ApiPropertyOptional({
    default: false,
    description: 'Set true to proceed when ERROR rows exist (ERROR rows remain skipped)',
  })
  @IsOptional()
  @IsBoolean()
  skipErrors?: boolean;
}

export class ImportJobViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  jobId!: string;

  @ApiProperty({ enum: ImportType })
  type!: ImportType;

  @ApiProperty({ enum: DuplicatePolicy })
  duplicatePolicy!: DuplicatePolicy;

  @ApiProperty()
  fileKey!: string;

  @ApiProperty({ enum: ImportStage })
  stage!: ImportStage;

  @ApiProperty({ enum: JobStatus })
  jobStatus!: JobStatus;

  @ApiProperty()
  totalRows!: number;

  @ApiProperty()
  readyCount!: number;

  @ApiProperty()
  warningCount!: number;

  @ApiProperty()
  errorCount!: number;

  @ApiProperty()
  createdCount!: number;

  @ApiProperty()
  updatedCount!: number;

  @ApiProperty()
  skippedCount!: number;

  @ApiPropertyOptional({ nullable: true })
  reportFileKey!: string | null;

  @ApiPropertyOptional({ nullable: true })
  error!: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class ImportRowsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ImportRowStatus })
  @IsOptional()
  @IsEnum(ImportRowStatus)
  status?: ImportRowStatus;
}

export class ImportRowViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  sheet!: string;

  @ApiProperty()
  rowNumber!: number;

  @ApiProperty({ enum: ImportRowStatus })
  status!: ImportRowStatus;

  @ApiProperty({ type: [String] })
  messages!: string[];

  @ApiProperty({ type: Object })
  raw!: Record<string, unknown>;

  @ApiPropertyOptional({ type: Object, nullable: true })
  normalized!: Record<string, unknown> | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  targetRecordId!: string | null;
}

export class ImportReportResponseDto {
  @ApiProperty({ format: 'uuid' })
  importJobId!: string;

  @ApiProperty({ example: 'https://bucket.example.com/...' })
  downloadUrl!: string;

  @ApiProperty()
  expiresInSeconds!: number;
}
