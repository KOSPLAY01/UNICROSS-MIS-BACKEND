import { ApiProperty } from '@nestjs/swagger';

export class HealthLivenessDto {
  @ApiProperty({ example: 'ok' })
  status!: string;

  @ApiProperty({ example: '2026-11-30T12:00:00.000Z' })
  timestamp!: string;
}

export class HealthReadinessDto {
  @ApiProperty({ example: 'ready' })
  status!: string;

  @ApiProperty({ example: 'up' })
  database!: string;

  @ApiProperty({
    example: { ok: true, mode: 'memory' },
  })
  storage!: {
    ok: boolean;
    mode: string;
    error?: string;
  };
}
