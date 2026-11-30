import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { JobStatus, JobType, LevelChangeSource } from '../../generated/prisma/client';
import { StudentListQueryDto } from '../../records/dto/records-actions.dto';

export const MANUAL_LEVEL_ACTIONS = ['increment', 'decrement', 'set'] as const;
export const BULK_LEVEL_ACTIONS = ['increment', 'decrement'] as const;

export class AdjustStudentLevelDto {
  @ApiProperty({ enum: MANUAL_LEVEL_ACTIONS, example: 'increment' })
  @IsIn(MANUAL_LEVEL_ACTIONS)
  action!: (typeof MANUAL_LEVEL_ACTIONS)[number];

  @ApiPropertyOptional({ example: 300, minimum: 100, maximum: 900 })
  @ValidateIf((o: AdjustStudentLevelDto) => o.action === 'set')
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(900)
  level?: number;

  @ApiProperty({ example: 'Promoted after Senate approval' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class BulkLevelActionDto {
  @ApiPropertyOptional({ type: [String], format: 'uuid' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('4', { each: true })
  ids?: string[];

  @ApiPropertyOptional({ type: StudentListQueryDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => StudentListQueryDto)
  filter?: StudentListQueryDto;

  @ApiProperty({ enum: BULK_LEVEL_ACTIONS, example: 'increment' })
  @IsIn(BULK_LEVEL_ACTIONS)
  action!: (typeof BULK_LEVEL_ACTIONS)[number];

  @ApiProperty({ example: 'Senate batch promotion for Computing faculty' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ default: true })
  @IsBoolean()
  preview!: boolean;
}

export class BulkLevelSkippedItemDto {
  @ApiProperty({ format: 'uuid' })
  studentId!: string;

  @ApiPropertyOptional({ nullable: true })
  matricNumber!: string | null;

  @ApiProperty()
  reason!: string;
}

export class BulkLevelSampleItemDto {
  @ApiProperty({ format: 'uuid' })
  studentId!: string;

  @ApiPropertyOptional({ nullable: true })
  matricNumber!: string | null;

  @ApiProperty()
  fromLevel!: number;

  @ApiProperty()
  toLevel!: number;
}

export class BulkLevelActionResponseDto {
  @ApiProperty()
  preview!: boolean;

  @ApiProperty({ enum: BULK_LEVEL_ACTIONS })
  action!: 'increment' | 'decrement';

  @ApiPropertyOptional({ format: 'uuid' })
  jobId?: string;

  @ApiPropertyOptional({ enum: JobStatus })
  status?: JobStatus;

  @ApiPropertyOptional({ enum: JobType })
  type?: JobType;

  @ApiPropertyOptional()
  totalMatched?: number;

  @ApiPropertyOptional()
  eligibleCount?: number;

  @ApiPropertyOptional()
  skippedCount?: number;

  @ApiPropertyOptional({ type: Object })
  skipReasons?: Record<string, number>;

  @ApiPropertyOptional({ type: [BulkLevelSampleItemDto] })
  sample?: BulkLevelSampleItemDto[];

  @ApiPropertyOptional({ type: [BulkLevelSkippedItemDto] })
  skipped?: BulkLevelSkippedItemDto[];
}

export class LevelHistoryItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  studentId!: string;

  @ApiProperty()
  fromLevel!: number;

  @ApiProperty()
  toLevel!: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  sessionId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  sessionLabel!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  runId!: string | null;

  @ApiProperty({ enum: LevelChangeSource })
  source!: LevelChangeSource;

  @ApiPropertyOptional({ nullable: true })
  reason!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  changedById!: string | null;

  @ApiProperty()
  changedAt!: Date;
}
