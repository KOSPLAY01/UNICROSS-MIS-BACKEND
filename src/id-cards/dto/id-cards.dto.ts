import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/pagination/pagination.dto';
import { CardStatus, HolderType, JobStatus } from '../../generated/prisma/client';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class VirtualIdCardDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'UCS-000001' })
  cardNumber!: string;

  @ApiProperty({ enum: HolderType })
  holderType!: HolderType;

  @ApiProperty({ enum: CardStatus })
  status!: CardStatus;

  @ApiProperty({ example: 'Grace Bassey' })
  name!: string;

  @ApiProperty({ example: 'B.Sc. Computer Science' })
  programmeOrDepartment!: string;

  @ApiPropertyOptional({ nullable: true, example: 'B.Sc. Computer Science' })
  programme!: string | null;

  @ApiPropertyOptional({ nullable: true, example: null })
  department!: string | null;

  @ApiProperty({ example: 'UNI/CSC/2026/001' })
  idNumber!: string;

  @ApiPropertyOptional({ nullable: true, example: '+2348031112222' })
  phone!: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'O+' })
  bloodGroup!: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Calabar Campus' })
  campus!: string | null;

  @ApiPropertyOptional({ nullable: true, example: 2030 })
  expiryYear!: number | null;

  @ApiProperty({ description: 'SVG string encoding VERIFY_BASE_URL/token' })
  qrSvg!: string;

  @ApiPropertyOptional({ nullable: true })
  photoUrl!: string | null;

  @ApiProperty()
  issuedAt!: Date;
}

export class IdCardListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: HolderType })
  @IsOptional()
  @IsEnum(HolderType)
  holderType?: HolderType;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @ApiPropertyOptional({ enum: CardStatus })
  @IsOptional()
  @IsEnum(CardStatus)
  status?: CardStatus;

  @ApiPropertyOptional({ description: 'Search cardNumber, name, matricNumber, or computerNumber' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class AdminIdCardViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'UCS-000001' })
  cardNumber!: string;

  @ApiProperty({ example: 'V1StGXR8_Z5jdHi6B-myT' })
  token!: string;

  @ApiProperty({ enum: HolderType })
  holderType!: HolderType;

  @ApiProperty({ enum: CardStatus })
  status!: CardStatus;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  studentId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  staffId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  idNumber!: string | null;

  @ApiPropertyOptional({ nullable: true })
  fullName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  programmeOrDepartment!: string | null;

  @ApiPropertyOptional({ nullable: true })
  campusName!: string | null;

  @ApiProperty()
  hasPhoto!: boolean;

  @ApiPropertyOptional({ nullable: true })
  expiryYear!: number | null;

  @ApiProperty()
  issuedAt!: Date;

  @ApiPropertyOptional({ nullable: true })
  revokedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  revokedReason!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  replacedById!: string | null;
}

export class IdCardPdfResponseDto {
  @ApiProperty({ format: 'uuid' })
  cardId!: string;

  @ApiProperty({ example: 'UCS-000001' })
  cardNumber!: string;

  @ApiProperty()
  downloadUrl!: string;

  @ApiProperty()
  expiresInSeconds!: number;
}

export class IdCardBatchFilterDto {
  @ApiPropertyOptional({ enum: HolderType })
  @IsOptional()
  @IsEnum(HolderType)
  holderType?: HolderType;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @ApiPropertyOptional({ enum: CardStatus })
  @IsOptional()
  @IsEnum(CardStatus)
  status?: CardStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class PrintBatchDto {
  @ApiPropertyOptional({ type: [String], format: 'uuid', maxItems: 500 })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('4', { each: true })
  ids?: string[];

  @ApiPropertyOptional({ type: IdCardBatchFilterDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => IdCardBatchFilterDto)
  filter?: IdCardBatchFilterDto;
}

export class BatchSkippedCardDto {
  @ApiProperty({ format: 'uuid' })
  cardId!: string;

  @ApiProperty()
  cardNumber!: string;

  @ApiProperty()
  reason!: string;
}

export class IdCardBatchViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  jobId!: string | null;

  @ApiProperty({ enum: JobStatus })
  status!: JobStatus;

  @ApiProperty()
  totalCount!: number;

  @ApiProperty()
  processedCount!: number;

  @ApiProperty({ type: [BatchSkippedCardDto] })
  skipped!: BatchSkippedCardDto[];

  @ApiPropertyOptional({ nullable: true })
  fileKey!: string | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class IdCardBatchDownloadDto {
  @ApiProperty({ format: 'uuid' })
  batchId!: string;

  @ApiProperty()
  downloadUrl!: string;

  @ApiProperty()
  expiresInSeconds!: number;
}

export class RevokeCardDto {
  @ApiProperty({ example: 'Card reported lost by holder' })
  @Transform(trimString)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ReissueCardDto {
  @ApiPropertyOptional({ example: 'Damaged card replacement' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason?: string;
}
