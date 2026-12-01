import { Injectable } from '@nestjs/common';
import { ClockService } from '../common/clock/clock.service';
import { AppConfigService } from '../config/app-config.service';
import { HolderType, RecordStatus } from '../generated/prisma/client';
import { buildHolderFullName, resolveEffectiveCardStatus } from '../id-cards/card-status.util';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { VerifyResponseDto } from './dto/verify.dto';

const MIN_VERIFY_DURATION_MS = 25;

@Injectable()
export class VerifyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
    private readonly clock: ClockService,
  ) {}

  async verifyToken(token: string): Promise<VerifyResponseDto> {
    const startMs = Date.now();
    try {
      const normalized = token.trim();
      if (!normalized || normalized.length > 64) {
        return { status: 'NOT_FOUND' };
      }

      const card = await this.prisma.idCard.findUnique({
        where: { token: normalized },
        include: {
          student: {
            select: {
              firstName: true,
              middleName: true,
              lastName: true,
              matricNumber: true,
              photoKey: true,
              status: true,
              campus: { select: { name: true } },
              programme: { select: { name: true } },
            },
          },
          staff: {
            select: {
              firstName: true,
              otherNames: true,
              surname: true,
              computerNumber: true,
              photoKey: true,
              status: true,
              campus: { select: { name: true } },
              orgUnit: { select: { name: true } },
            },
          },
        },
      });

      if (!card) {
        return { status: 'NOT_FOUND' };
      }

      const isStudent = card.holderType === HolderType.STUDENT;
      const holderStatus = isStudent ? card.student?.status : card.staff?.status;
      const effectiveStatus = resolveEffectiveCardStatus({
        cardStatus: card.status,
        holderStatus,
        expiryYear: card.expiryYear,
        todayLagosIso: this.clock.todayLagosIso(),
      });

      if (effectiveStatus === 'REVOKED') {
        return { status: 'REVOKED' };
      }
      if (effectiveStatus === 'EXPIRED') {
        return { status: 'EXPIRED' };
      }
      if (holderStatus !== RecordStatus.APPROVED) {
        return { status: 'NOT_FOUND' };
      }

      const photoKey = isStudent ? card.student?.photoKey : card.staff?.photoKey;
      const photoUrl = photoKey
        ? await this.storage.createPresignedGetUrl(
            photoKey,
            this.config.verifyPhotoSignedUrlTtlSeconds,
          )
        : null;

      if (isStudent && card.student) {
        const result: VerifyResponseDto = {
          status: 'VALID',
          holderType: HolderType.STUDENT,
          photoUrl,
          name: buildHolderFullName([
            card.student.firstName,
            card.student.middleName,
            card.student.lastName,
          ]),
          programmeOrDepartment: card.student.programme?.name ?? '-',
          campus: card.student.campus?.name ?? null,
          idNumber: card.student.matricNumber ?? '-',
        };
        if (card.expiryYear !== null) {
          result.expiryYear = card.expiryYear;
        }
        return result;
      }

      if (!isStudent && card.staff) {
        return {
          status: 'VALID',
          holderType: HolderType.STAFF,
          photoUrl,
          name: buildHolderFullName([
            card.staff.firstName,
            card.staff.otherNames,
            card.staff.surname,
          ]),
          programmeOrDepartment: card.staff.orgUnit?.name ?? '-',
          campus: card.staff.campus?.name ?? null,
          idNumber: card.staff.computerNumber ?? '-',
        };
      }

      return { status: 'NOT_FOUND' };
    } finally {
      const elapsed = Date.now() - startMs;
      if (elapsed < MIN_VERIFY_DURATION_MS) {
        await new Promise((resolve) => setTimeout(resolve, MIN_VERIFY_DURATION_MS - elapsed));
      }
    }
  }
}
