import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  Degree,
  GuardianRelationship,
  MaritalStatus,
  Sex,
  StaffType,
} from '../../generated/prisma/client';
import { BLOOD_GROUP_LABELS, BloodGroupLabel } from '../blood-group.util';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class GuardianInputDto {
  @ApiPropertyOptional({ example: 'Mr.' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  title?: string | null;

  @ApiProperty({ example: 'John Doe Sr.' })
  @Transform(trimString)
  @IsString()
  @MaxLength(160)
  name!: string;

  @ApiProperty({ example: '+2348011122233' })
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  phone!: string;

  @ApiProperty({ example: '12 Ekpo Abasi Street, Calabar' })
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  address!: string;

  @ApiProperty({ enum: GuardianRelationship, example: GuardianRelationship.FATHER })
  @IsEnum(GuardianRelationship)
  relationship!: GuardianRelationship;
}

export class StaffQualificationInputDto {
  @ApiPropertyOptional({ enum: Degree, example: Degree.BSC })
  @IsOptional()
  @IsEnum(Degree)
  degree?: Degree | null;

  @ApiPropertyOptional({ example: 'Computer Science' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(160)
  field?: string | null;

  @ApiPropertyOptional({ example: 'University of Calabar' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  institution?: string | null;

  @ApiPropertyOptional({ example: 2018 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1940)
  @Max(2100)
  year?: number | null;
}

export class UpdateMyContactDto {
  @ApiPropertyOptional({ example: '+2348022233344' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  phone?: string;

  @ApiPropertyOptional({ example: '45 Marian Road, Calabar' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  address?: string;
}

export class UpdateMyProfileDto {
  // Student fields
  @ApiPropertyOptional({ example: 'UNI/CSC/2026/001' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  matricNumber?: string | null;

  @ApiPropertyOptional({ example: '2026123456AB' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  jambRegNo?: string | null;

  @ApiPropertyOptional({ example: 'Ada' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  firstName?: string | null;

  @ApiPropertyOptional({ example: 'Ngozi' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  middleName?: string | null;

  @ApiPropertyOptional({ example: 'Okafor' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  lastName?: string | null;

  @ApiPropertyOptional({ example: '+2348011122233' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  phone?: string | null;

  @ApiPropertyOptional({ example: 'ada.okafor@unicross.edu.ng' })
  @IsOptional()
  @Transform(trimString)
  @IsEmail()
  email?: string | null;

  @ApiPropertyOptional({ example: '12 Ekpo Abasi Street, Calabar' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @ApiPropertyOptional({ enum: Sex })
  @IsOptional()
  @IsEnum(Sex)
  sex?: Sex | null;

  @ApiPropertyOptional({ enum: MaritalStatus })
  @IsOptional()
  @IsEnum(MaritalStatus)
  maritalStatus?: MaritalStatus | null;

  @ApiPropertyOptional({ enum: BLOOD_GROUP_LABELS, example: 'O+' })
  @IsOptional()
  @IsIn(BLOOD_GROUP_LABELS)
  bloodGroup?: BloodGroupLabel | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  campusId?: string | null;

  @ApiPropertyOptional({ format: 'uuid', description: 'Optional helper for hierarchy check' })
  @IsOptional()
  @IsUUID()
  facultyId?: string | null;

  @ApiPropertyOptional({ format: 'uuid', description: 'Optional helper for hierarchy check' })
  @IsOptional()
  @IsUUID()
  departmentId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  programmeId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  entryModeId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  entrySessionId?: string | null;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(900)
  level?: number | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  stateId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  lgaId?: string | null;

  @ApiPropertyOptional({ type: [GuardianInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GuardianInputDto)
  guardians?: GuardianInputDto[];

  // Staff fields
  @ApiPropertyOptional({ example: 'UNI/STF/1001' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  computerNumber?: string | null;

  @ApiPropertyOptional({ example: 'Emeka' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  otherNames?: string | null;

  @ApiPropertyOptional({ example: 'Bassey' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  surname?: string | null;

  @ApiPropertyOptional({ example: '1988-05-14' })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string | null;

  @ApiPropertyOptional({ enum: StaffType })
  @IsOptional()
  @IsEnum(StaffType)
  staffType?: StaffType | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  orgUnitId?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  rankId?: string | null;

  @ApiPropertyOptional({ example: 'CONUASS' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  salaryStructure?: string | null;

  @ApiPropertyOptional({ example: '4' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  gradeLevel?: string | null;

  @ApiPropertyOptional({ example: '2016-09-01' })
  @IsOptional()
  @IsDateString()
  firstAppointmentDate?: string | null;

  @ApiPropertyOptional({ example: '2018-09-01' })
  @IsOptional()
  @IsDateString()
  confirmationDate?: string | null;

  @ApiPropertyOptional({ example: '2022-10-01' })
  @IsOptional()
  @IsDateString()
  presentRankDate?: string | null;

  @ApiPropertyOptional({ example: 'Distributed Systems' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  areaOfSpecialization?: string | null;

  @ApiPropertyOptional({ type: [StaffQualificationInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StaffQualificationInputDto)
  qualifications?: StaffQualificationInputDto[];
}

export class CreateStudentDto {
  @ApiProperty({ example: 'UNI/CSC/2026/001' })
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  matricNumber!: string;

  @ApiPropertyOptional({ example: '2026123456AB' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  jambRegNo?: string | null;

  @ApiProperty({ example: 'Ada' })
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  firstName!: string;

  @ApiPropertyOptional({ example: 'Ngozi' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  middleName?: string | null;

  @ApiProperty({ example: 'Okafor' })
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  lastName!: string;

  @ApiProperty({ example: '+2348011122233' })
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  phone!: string;

  @ApiProperty({ example: 'ada.okafor@unicross.edu.ng' })
  @Transform(trimString)
  @IsEmail()
  email!: string;

  @ApiProperty({ example: '12 Ekpo Abasi Street, Calabar' })
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  address!: string;

  @ApiProperty({ enum: Sex })
  @IsEnum(Sex)
  sex!: Sex;

  @ApiProperty({ enum: MaritalStatus })
  @IsEnum(MaritalStatus)
  maritalStatus!: MaritalStatus;

  @ApiProperty({ enum: BLOOD_GROUP_LABELS, example: 'O+' })
  @IsIn(BLOOD_GROUP_LABELS)
  bloodGroup!: BloodGroupLabel;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  campusId!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  facultyId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  programmeId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  entryModeId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  entrySessionId!: string;

  @ApiPropertyOptional({ example: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(900)
  level?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  deferredYears?: number;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  stateId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  lgaId!: string;

  @ApiPropertyOptional({ type: [GuardianInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GuardianInputDto)
  guardians?: GuardianInputDto[];
}

export class UpdateStudentDto {
  @ApiPropertyOptional({ example: 'UNI/CSC/2026/001' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  matricNumber?: string;

  @ApiPropertyOptional({ example: '2026123456AB' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  jambRegNo?: string | null;

  @ApiPropertyOptional({ example: 'Ada' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Ngozi' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  middleName?: string | null;

  @ApiPropertyOptional({ example: 'Okafor' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({ example: '+2348011122233' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  phone?: string;

  @ApiPropertyOptional({ example: 'ada.okafor@unicross.edu.ng' })
  @IsOptional()
  @Transform(trimString)
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: '12 Ekpo Abasi Street, Calabar' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(300)
  address?: string;

  @ApiPropertyOptional({ enum: Sex })
  @IsOptional()
  @IsEnum(Sex)
  sex?: Sex;

  @ApiPropertyOptional({ enum: MaritalStatus })
  @IsOptional()
  @IsEnum(MaritalStatus)
  maritalStatus?: MaritalStatus;

  @ApiPropertyOptional({ enum: BLOOD_GROUP_LABELS })
  @IsOptional()
  @IsIn(BLOOD_GROUP_LABELS)
  bloodGroup?: BloodGroupLabel;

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

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  entryModeId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  entrySessionId?: string;

  @ApiPropertyOptional({ example: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(900)
  level?: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10)
  deferredYears?: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  stateId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  lgaId?: string;

  @ApiPropertyOptional({ type: [GuardianInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GuardianInputDto)
  guardians?: GuardianInputDto[];
}

export class CreateStaffDto {
  @ApiProperty({ example: 'UNI/STF/1001' })
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  computerNumber!: string;

  @ApiProperty({ example: 'Emeka' })
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  firstName!: string;

  @ApiPropertyOptional({ example: 'Ikechukwu' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  otherNames?: string | null;

  @ApiProperty({ example: 'Bassey' })
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  surname!: string;

  @ApiProperty({ example: '+2348011122233' })
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  phone!: string;

  @ApiProperty({ example: 'emeka.bassey@unicross.edu.ng' })
  @Transform(trimString)
  @IsEmail()
  email!: string;

  @ApiProperty({ enum: Sex })
  @IsEnum(Sex)
  sex!: Sex;

  @ApiProperty({ enum: BLOOD_GROUP_LABELS, example: 'A+' })
  @IsIn(BLOOD_GROUP_LABELS)
  bloodGroup!: BloodGroupLabel;

  @ApiProperty({ example: '1988-05-14' })
  @IsDateString()
  dateOfBirth!: string;

  @ApiProperty({ enum: StaffType })
  @IsEnum(StaffType)
  staffType!: StaffType;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  campusId!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  facultyId?: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  orgUnitId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  rankId!: string;

  @ApiPropertyOptional({ example: 'CONUASS' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  salaryStructure?: string;

  @ApiPropertyOptional({ example: '4' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  gradeLevel?: string;

  @ApiProperty({ example: '2016-09-01' })
  @IsDateString()
  firstAppointmentDate!: string;

  @ApiPropertyOptional({ example: '2018-09-01' })
  @IsOptional()
  @IsDateString()
  confirmationDate?: string | null;

  @ApiPropertyOptional({ example: '2022-10-01' })
  @IsOptional()
  @IsDateString()
  presentRankDate?: string | null;

  @ApiPropertyOptional({ example: 'Distributed Systems' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  areaOfSpecialization?: string | null;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  stateId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  lgaId!: string;

  @ApiPropertyOptional({ type: [StaffQualificationInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StaffQualificationInputDto)
  qualifications?: StaffQualificationInputDto[];
}

export class UpdateStaffDto {
  @ApiPropertyOptional({ example: 'UNI/STF/1001' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  computerNumber?: string;

  @ApiPropertyOptional({ example: 'Emeka' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Ikechukwu' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  otherNames?: string | null;

  @ApiPropertyOptional({ example: 'Bassey' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  surname?: string;

  @ApiPropertyOptional({ example: '+2348011122233' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  phone?: string;

  @ApiPropertyOptional({ example: 'emeka.bassey@unicross.edu.ng' })
  @IsOptional()
  @Transform(trimString)
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ enum: Sex })
  @IsOptional()
  @IsEnum(Sex)
  sex?: Sex;

  @ApiPropertyOptional({ enum: BLOOD_GROUP_LABELS })
  @IsOptional()
  @IsIn(BLOOD_GROUP_LABELS)
  bloodGroup?: BloodGroupLabel;

  @ApiPropertyOptional({ example: '1988-05-14' })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @ApiPropertyOptional({ enum: StaffType })
  @IsOptional()
  @IsEnum(StaffType)
  staffType?: StaffType;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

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
  orgUnitId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  rankId?: string;

  @ApiPropertyOptional({ example: 'CONUASS' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  salaryStructure?: string;

  @ApiPropertyOptional({ example: '4' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  gradeLevel?: string;

  @ApiPropertyOptional({ example: '2016-09-01' })
  @IsOptional()
  @IsDateString()
  firstAppointmentDate?: string;

  @ApiPropertyOptional({ example: '2018-09-01' })
  @IsOptional()
  @IsDateString()
  confirmationDate?: string | null;

  @ApiPropertyOptional({ example: '2022-10-01' })
  @IsOptional()
  @IsDateString()
  presentRankDate?: string | null;

  @ApiPropertyOptional({ example: 'Distributed Systems' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  areaOfSpecialization?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  stateId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  lgaId?: string;

  @ApiPropertyOptional({ type: [StaffQualificationInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StaffQualificationInputDto)
  qualifications?: StaffQualificationInputDto[];
}
