import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export const CHECK_ID_TYPES = ['matricNumber', 'jambRegNo', 'computerNumber'] as const;
export type CheckIdType = (typeof CHECK_ID_TYPES)[number];

export class CheckIdQueryDto {
  @ApiProperty({ enum: CHECK_ID_TYPES, example: 'matricNumber' })
  @IsIn(CHECK_ID_TYPES)
  type!: CheckIdType;

  @ApiProperty({ example: 'UNI/CSC/2026/001' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  value!: string;
}

export class CheckIdResponseDto {
  @ApiProperty({ enum: ['FREE', 'TAKEN', 'CLAIMABLE'], example: 'FREE' })
  status!: 'FREE' | 'TAKEN' | 'CLAIMABLE';
}

export class OptionRefDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Calabar Campus' })
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  code?: string | null;
}

export class OptionFacultyDto extends OptionRefDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  campusId!: string | null;
}

export class OptionDepartmentDto extends OptionRefDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  facultyId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  campusId!: string | null;
}

export class OptionEntryRuleDto {
  @ApiProperty({ format: 'uuid' })
  entryModeId!: string;

  @ApiProperty({ example: 'UTME' })
  entryModeCode!: string;

  @ApiProperty({ example: 'UTME' })
  entryModeName!: string;

  @ApiProperty({ example: 100 })
  startLevel!: number;

  @ApiProperty({ example: 4 })
  durationYears!: number;

  @ApiProperty({ example: 400 })
  finalLevel!: number;
}

export class OptionProgrammeDto extends OptionRefDto {
  @ApiProperty({ format: 'uuid' })
  departmentId!: string;

  @ApiProperty({ type: [OptionEntryRuleDto] })
  entryRules!: OptionEntryRuleDto[];
}

export class OptionSessionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: '2026/2027' })
  label!: string;

  @ApiProperty({ example: 2026 })
  startYear!: number;

  @ApiProperty({ example: '2026-10-01' })
  startDate!: string;

  @ApiProperty({ example: true })
  isCurrent!: boolean;
}

export class OptionLgaDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Calabar South' })
  name!: string;
}

export class OptionStateDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Cross River' })
  name!: string;

  @ApiProperty({ example: 'CRS' })
  code!: string;

  @ApiProperty({ type: [OptionLgaDto] })
  lgas!: OptionLgaDto[];
}

export class OptionRankDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Lecturer I' })
  name!: string;

  @ApiProperty({ example: 'ACADEMIC' })
  track!: string;

  @ApiProperty({ example: 'CONUASS' })
  salaryStructure!: string;

  @ApiProperty({ example: '4' })
  gradeLevel!: string;
}

export class SignupOptionsResponseDto {
  @ApiProperty({ enum: ['STUDENT', 'STAFF'] })
  type!: 'STUDENT' | 'STAFF';

  @ApiProperty({ type: [OptionRefDto] })
  campuses!: OptionRefDto[];

  @ApiProperty({ type: [OptionFacultyDto] })
  faculties!: OptionFacultyDto[];

  @ApiProperty({ type: [OptionDepartmentDto] })
  departments!: OptionDepartmentDto[];

  @ApiProperty({ type: [OptionStateDto] })
  states!: OptionStateDto[];

  @ApiPropertyOptional({ type: [OptionProgrammeDto] })
  programmes?: OptionProgrammeDto[];

  @ApiPropertyOptional({ type: [OptionRefDto] })
  entryModes?: OptionRefDto[];

  @ApiPropertyOptional({ type: [OptionSessionDto] })
  sessions?: OptionSessionDto[];

  @ApiPropertyOptional({ type: [OptionRankDto] })
  ranks?: OptionRankDto[];

  @ApiPropertyOptional({ type: [OptionRefDto] })
  staffCategories?: OptionRefDto[];

  @ApiProperty({
    example: {
      sex: ['MALE', 'FEMALE'],
      bloodGroup: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
    },
  })
  enums!: Record<string, readonly string[]>;
}
