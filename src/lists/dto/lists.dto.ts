import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/pagination/pagination.dto';
import { OrgUnitType, RankTrack } from '../../generated/prisma/client';

export const LIST_TYPES = [
  'campuses',
  'faculties',
  'departments',
  'programmes',
  'ranks',
  'staff-categories',
  'entry-modes',
  'sessions',
] as const;

export type ListType = (typeof LIST_TYPES)[number];

const trimOpt = ({ value }: { value: unknown }) =>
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

@ValidatorConstraint({ name: 'isLevelMultipleOf100', async: false })
export class IsLevelMultipleOf100 implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return (
      typeof value === 'number' && Number.isInteger(value) && value >= 100 && value % 100 === 0
    );
  }

  defaultMessage(): string {
    return 'startLevel must be a positive multiple of 100 (e.g. 100, 200)';
  }
}

export class ListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 'Calabar' })
  @IsOptional()
  @Transform(trimOpt)
  @IsString()
  q?: string;

  @ApiPropertyOptional({ default: false, example: false })
  @IsOptional()
  @Transform(parseOptionalBool)
  @IsBoolean()
  includeRetired?: boolean = false;

  @ApiPropertyOptional({ format: 'uuid', description: 'Filter departments by faculty ID' })
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Filter programmes by department ID' })
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Filter faculties/departments by campus ID' })
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @ApiPropertyOptional({ enum: RankTrack, description: 'Filter ranks by track' })
  @IsOptional()
  @IsEnum(RankTrack)
  track?: RankTrack;
}

export class UpsertListItemDto {
  @ApiPropertyOptional({ example: 'Calabar Campus' })
  @IsOptional()
  @Transform(trimOpt)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ example: 'CAL' })
  @IsOptional()
  @Transform(trimOpt)
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  code?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Faculty ID when creating/updating departments',
  })
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Optional campus ID for faculties/departments',
  })
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Department ID when creating/updating programmes',
  })
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional({ enum: RankTrack, example: RankTrack.ACADEMIC })
  @IsOptional()
  @IsEnum(RankTrack)
  track?: RankTrack;

  @ApiPropertyOptional({ example: 'CONUASS' })
  @IsOptional()
  @Transform(trimOpt)
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  salaryStructure?: string;

  @ApiPropertyOptional({ example: '05' })
  @IsOptional()
  @Transform(trimOpt)
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  gradeLevel?: string;

  @ApiPropertyOptional({ example: '2026/2027', description: 'Session label' })
  @IsOptional()
  @Transform(trimOpt)
  @IsString()
  @MinLength(4)
  @MaxLength(30)
  label?: string;

  @ApiPropertyOptional({ example: 2026, description: 'Session start year' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1950)
  @Max(2150)
  startYear?: number;

  @ApiPropertyOptional({ example: '2026-10-01', description: 'Session start date (YYYY-MM-DD)' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    example: true,
    description: 'Set false to soft-retire or true to restore',
  })
  @IsOptional()
  @Transform(parseOptionalBool)
  @IsBoolean()
  isActive?: boolean;
}

export class ListItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({ example: 'Calabar Campus' })
  name?: string;

  @ApiPropertyOptional({ example: 'CAL', nullable: true })
  code?: string | null;

  @ApiPropertyOptional({ enum: OrgUnitType })
  type?: OrgUnitType;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  parentId?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  campusId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  departmentId?: string;

  @ApiPropertyOptional({ enum: RankTrack })
  track?: RankTrack;

  @ApiPropertyOptional({ example: 'CONUASS' })
  salaryStructure?: string;

  @ApiPropertyOptional({ example: '05' })
  gradeLevel?: string;

  @ApiPropertyOptional({ example: '2026/2027' })
  label?: string;

  @ApiPropertyOptional({ example: 2026 })
  startYear?: number;

  @ApiPropertyOptional()
  startDate?: Date;

  @ApiPropertyOptional({ example: true })
  isCurrent?: boolean;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiPropertyOptional({ nullable: true })
  retiredAt!: Date | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class UpsertEntryRuleDto {
  @ApiProperty({ example: 100, description: 'Must be a multiple of 100 (e.g. 100, 200)' })
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Validate(IsLevelMultipleOf100)
  startLevel!: number;

  @ApiProperty({ example: 4, minimum: 1, maximum: 10 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  durationYears!: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(parseOptionalBool)
  @IsBoolean()
  isActive?: boolean;
}

export class ProgrammeEntryRuleDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  programmeId!: string;

  @ApiProperty({ format: 'uuid' })
  entryModeId!: string;

  @ApiProperty({ example: 100 })
  startLevel!: number;

  @ApiProperty({ example: 4 })
  durationYears!: number;

  @ApiProperty({ example: 400 })
  finalLevel!: number;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiPropertyOptional()
  entryMode?: {
    id: string;
    code: string;
    name: string;
  };
}

export class CreateRankAliasDto {
  @ApiProperty({ example: 'SNR. LECTURER' })
  @Transform(trimOpt)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  alias!: string;
}

export class RankAliasDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  rankId!: string;

  @ApiProperty({ example: 'SNR. LECTURER' })
  alias!: string;

  @ApiProperty({ example: 'snr. lecturer' })
  normalizedAlias!: string;

  @ApiProperty()
  createdAt!: Date;
}
