import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsString, Length, Matches, Equals } from 'class-validator';
import { RecordStatus, Role } from '../../generated/prisma/client';
import { IsStrongAppPassword } from '../password-policy';

const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class RegisterDto {
  @ApiProperty({ enum: ['student', 'staff'], example: 'student' })
  @IsIn(['student', 'staff'])
  type!: 'student' | 'staff';

  @ApiProperty({ example: 'student.demo@unicross.edu.ng' })
  @Transform(normalizeEmail)
  @IsEmail()
  email!: string;

  @ApiProperty({ example: '+2348012345678' })
  @Transform(trimString)
  @IsString()
  @Length(7, 25)
  phone!: string;

  @ApiProperty({ example: 'StrongPass#2026' })
  @IsString()
  @IsStrongAppPassword()
  password!: string;

  @ApiProperty({ example: true, description: 'NDPA 2023 data processing consent acceptance' })
  @IsBoolean()
  @Equals(true, { message: 'consent must be true' })
  consent!: boolean;
}

export class VerifyEmailDto {
  @ApiProperty({ example: 'student.demo@unicross.edu.ng' })
  @Transform(normalizeEmail)
  @IsEmail()
  email!: string;

  @ApiProperty({ example: '123456' })
  @Transform(trimString)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be a 6-digit numeric string' })
  code!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'admin@unicross.edu.ng' })
  @Transform(normalizeEmail)
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'ChangeMeAdmin123!' })
  @IsString()
  @Length(1, 128)
  password!: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'student.demo@unicross.edu.ng' })
  @Transform(normalizeEmail)
  @IsEmail()
  email!: string;
}

export class ResetPasswordDto {
  @ApiProperty({ example: 'student.demo@unicross.edu.ng' })
  @Transform(normalizeEmail)
  @IsEmail()
  email!: string;

  @ApiProperty({ example: '123456' })
  @Transform(trimString)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be a 6-digit numeric string' })
  code!: string;

  @ApiProperty({ example: 'NewStrongPass#2026' })
  @IsString()
  @IsStrongAppPassword()
  newPassword!: string;
}

export class ChangePasswordDto {
  @ApiProperty({ example: 'StrongPass#2026' })
  @IsString()
  @Length(1, 128)
  currentPassword!: string;

  @ApiProperty({ example: 'UpdatedPass#2026' })
  @IsString()
  @IsStrongAppPassword()
  newPassword!: string;
}

export class MessageResponseDto {
  @ApiProperty({ example: 'Operation completed successfully' })
  message!: string;
}

export class AuthMeResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'student.demo@unicross.edu.ng' })
  email!: string;

  @ApiProperty({ enum: Role, example: Role.STUDENT })
  role!: Role;

  @ApiPropertyOptional({ nullable: true })
  emailVerifiedAt!: Date | null;

  @ApiPropertyOptional({ enum: ['STUDENT', 'STAFF'], nullable: true })
  recordType!: 'STUDENT' | 'STAFF' | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  recordId!: string | null;

  @ApiPropertyOptional({ enum: RecordStatus, nullable: true })
  recordStatus!: RecordStatus | null;
}

export class LoginResponseDto {
  @ApiProperty({ example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' })
  accessToken!: string;

  @ApiProperty({ example: 900 })
  expiresIn!: number;

  @ApiProperty({ type: AuthMeResponseDto })
  user!: AuthMeResponseDto;
}

export class RefreshResponseDto {
  @ApiProperty({ example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' })
  accessToken!: string;

  @ApiProperty({ example: 900 })
  expiresIn!: number;
}
