import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CardStatus, RecordStatus, StaffType } from '../../generated/prisma/client';

export class CampusCountDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  campusId!: string | null;

  @ApiProperty({ example: 'Calabar Campus' })
  campusName!: string;

  @ApiProperty({ example: 42 })
  count!: number;
}

export class FacultyCountDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  facultyId!: string | null;

  @ApiProperty({ example: 'Physical Sciences' })
  facultyName!: string;

  @ApiProperty({ example: 42 })
  count!: number;
}

export class LevelCountDto {
  @ApiPropertyOptional({ nullable: true, example: 200 })
  level!: number | null;

  @ApiProperty({ example: 15 })
  count!: number;
}

export class StudentDashboardSummaryDto {
  @ApiProperty({ example: 120 })
  total!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    example: { DRAFT: 5, PENDING: 10, APPROVED: 100, RETURNED: 3, INACTIVE: 2 },
  })
  byStatus!: Record<RecordStatus, number>;

  @ApiProperty({ example: 10 })
  pendingApprovals!: number;

  @ApiProperty({ example: 4 })
  extraYearsCount!: number;

  @ApiProperty({ example: 1 })
  exceedsMaxCount!: number;

  @ApiProperty({ type: [CampusCountDto] })
  byCampus!: CampusCountDto[];

  @ApiProperty({ type: [FacultyCountDto] })
  byFaculty!: FacultyCountDto[];

  @ApiProperty({ type: [LevelCountDto] })
  byLevel!: LevelCountDto[];
}

export class StaffDashboardSummaryDto {
  @ApiProperty({ example: 35 })
  total!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    example: { DRAFT: 1, PENDING: 4, APPROVED: 29, RETURNED: 0, INACTIVE: 1 },
  })
  byStatus!: Record<RecordStatus, number>;

  @ApiProperty({ example: 4 })
  pendingApprovals!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    example: { ACADEMIC: 20, LIBRARY: 5, NON_TEACHING: 10 },
  })
  byType!: Record<StaffType, number>;

  @ApiProperty({ type: [CampusCountDto] })
  byCampus!: CampusCountDto[];
}

export class CardsDashboardSummaryDto {
  @ApiProperty({ example: 129 })
  total!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    example: { ACTIVE: 120, REVOKED: 3, EXPIRED: 4, REPLACED: 2 },
  })
  byStatus!: Record<CardStatus, number>;
}

export class DashboardSummaryDto {
  @ApiProperty({ example: 14 })
  pendingApprovalsTotal!: number;

  @ApiProperty({ example: 2 })
  maxExtraYears!: number;

  @ApiProperty({ type: StudentDashboardSummaryDto })
  students!: StudentDashboardSummaryDto;

  @ApiProperty({ type: StaffDashboardSummaryDto })
  staff!: StaffDashboardSummaryDto;

  @ApiProperty({ type: CardsDashboardSummaryDto })
  cards!: CardsDashboardSummaryDto;
}
