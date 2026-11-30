import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export class ProgressionSettingsDto {
  @ApiProperty({ example: 2, minimum: 0, maximum: 20 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  maxExtraYears!: number;

  @ApiProperty({ example: 7, minimum: 1, maximum: 365 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  undoWindowDays!: number;
}
