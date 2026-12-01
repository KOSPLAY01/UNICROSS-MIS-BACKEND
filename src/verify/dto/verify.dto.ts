import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HolderType } from '../../generated/prisma/client';

export type VerifyStatus = 'VALID' | 'EXPIRED' | 'REVOKED' | 'NOT_FOUND';

export class VerifyResponseDto {
  @ApiProperty({ enum: ['VALID', 'EXPIRED', 'REVOKED', 'NOT_FOUND'], example: 'VALID' })
  status!: VerifyStatus;

  @ApiPropertyOptional({ enum: HolderType })
  holderType?: HolderType;

  @ApiPropertyOptional({ nullable: true })
  photoUrl?: string | null;

  @ApiPropertyOptional({ example: 'Grace Bassey' })
  name?: string;

  @ApiPropertyOptional({ example: 'B.Sc. Computer Science' })
  programmeOrDepartment?: string;

  @ApiPropertyOptional({ nullable: true, example: 'Calabar Campus' })
  campus?: string | null;

  @ApiPropertyOptional({ example: 'UNI/CSC/2026/001' })
  idNumber?: string;

  @ApiPropertyOptional({ nullable: true, example: 2027 })
  expiryYear?: number;
}
