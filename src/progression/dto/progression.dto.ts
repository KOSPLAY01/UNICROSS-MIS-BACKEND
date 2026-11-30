import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/pagination/pagination.dto';
import { ProgressionTrigger, RunStatus } from '../../generated/prisma/client';

export class ProgressionSampleItemDto {
  @ApiProperty({ format: 'uuid' })
  studentId!: string;

  @ApiPropertyOptional({ nullable: true })
  matricNumber!: string | null;

  @ApiProperty()
  fromLevel!: number;

  @ApiProperty()
  toLevel!: number;

  @ApiProperty()
  extraYears!: number;
}

export class ProgressionSkippedItemDto {
  @ApiProperty({ format: 'uuid' })
  studentId!: string;

  @ApiPropertyOptional({ nullable: true })
  matricNumber!: string | null;

  @ApiProperty()
  reason!: string;
}

export class ProgressionPreviewResponseDto {
  @ApiProperty({ format: 'uuid' })
  sessionId!: string;

  @ApiProperty()
  sessionLabel!: string;

  @ApiProperty()
  startDate!: string;

  @ApiProperty()
  startDateReached!: boolean;

  @ApiProperty()
  alreadyRan!: boolean;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  existingRunId!: string | null;

  @ApiProperty()
  totalEvaluated!: number;

  @ApiProperty()
  promotedCount!: number;

  @ApiProperty()
  skippedCount!: number;

  @ApiProperty({ type: Object })
  skipReasons!: Record<string, number>;

  @ApiProperty({ type: [ProgressionSampleItemDto] })
  samplePromoted!: ProgressionSampleItemDto[];

  @ApiProperty({ type: [ProgressionSkippedItemDto] })
  skippedSample!: ProgressionSkippedItemDto[];
}

export class ProgressionRunViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  sessionId!: string;

  @ApiProperty()
  sessionLabel!: string;

  @ApiProperty({ enum: RunStatus })
  status!: RunStatus;

  @ApiProperty({ enum: ProgressionTrigger })
  trigger!: ProgressionTrigger;

  @ApiProperty()
  totalEligible!: number;

  @ApiProperty()
  promotedCount!: number;

  @ApiProperty()
  skippedCount!: number;

  @ApiPropertyOptional({ type: Object, nullable: true })
  skipped!: Record<string, unknown> | null;

  @ApiProperty()
  startedAt!: Date;

  @ApiPropertyOptional({ nullable: true })
  finishedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  undoneAt!: Date | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  triggeredById!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  undoneById!: string | null;

  @ApiProperty()
  createdAt!: Date;
}

export class ProgressionRunsQueryDto extends PaginationQueryDto {}

export class ProgressionUndoResponseDto {
  @ApiProperty({ format: 'uuid' })
  runId!: string;

  @ApiProperty({ enum: RunStatus })
  status!: RunStatus;

  @ApiProperty()
  revertedCount!: number;

  @ApiProperty()
  skippedNotLatestCount!: number;

  @ApiProperty()
  undoneAt!: Date;
}
