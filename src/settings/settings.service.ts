import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProgressionSettingsDto } from './dto/settings.dto';

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async getProgressionSettings(): Promise<ProgressionSettingsDto> {
    const rows = await this.prisma.setting.findMany({
      where: { key: { in: ['maxExtraYears', 'undoWindowDays'] } },
    });
    const map = new Map(rows.map((r) => [r.key, Number(r.value)]));
    return {
      maxExtraYears: map.get('maxExtraYears') ?? 2,
      undoWindowDays: map.get('undoWindowDays') ?? 7,
    };
  }

  async updateProgressionSettings(
    dto: ProgressionSettingsDto,
    updatedById: string,
  ): Promise<ProgressionSettingsDto> {
    await this.prisma.$transaction(async (tx) => {
      await tx.setting.upsert({
        where: { key: 'maxExtraYears' },
        create: { key: 'maxExtraYears', value: dto.maxExtraYears, updatedById },
        update: { value: dto.maxExtraYears, updatedById },
      });
      await tx.setting.upsert({
        where: { key: 'undoWindowDays' },
        create: { key: 'undoWindowDays', value: dto.undoWindowDays, updatedById },
        update: { value: dto.undoWindowDays, updatedById },
      });
    });

    return {
      maxExtraYears: dto.maxExtraYears,
      undoWindowDays: dto.undoWindowDays,
    };
  }
}
