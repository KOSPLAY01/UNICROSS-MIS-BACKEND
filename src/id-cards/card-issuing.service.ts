import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { nanoid } from 'nanoid';
import { ClockService } from '../common/clock/clock.service';
import { CardStatus, HolderType, IdCard, Prisma, RecordStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  RECORD_APPROVED_EVENT,
  RecordApprovedEventPayload,
} from '../records/admin-records.service';
import { computeStudentCardExpiryYear, formatCardNumber } from './card-status.util';

const BACKFILL_CHUNK_SIZE = 200;

export interface BackfillCardsResult {
  studentsIssued: number;
  staffIssued: number;
  totalIssued: number;
}

@Injectable()
export class CardIssuingService {
  private readonly logger = new Logger(CardIssuingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  @OnEvent(RECORD_APPROVED_EVENT)
  async handleRecordApproved(payload: RecordApprovedEventPayload): Promise<void> {
    await this.issueActiveCardIfMissing(payload.holderType, payload.recordId);
  }

  async issueActiveCardIfMissing(holderType: HolderType, recordId: string): Promise<IdCard | null> {
    return this.prisma.$transaction(
      async (tx) => {
        if (holderType === HolderType.STUDENT) {
          const existing = await tx.idCard.findFirst({
            where: {
              studentId: recordId,
              status: CardStatus.ACTIVE,
            },
          });
          if (existing) {
            return existing;
          }

          const student = await tx.student.findUnique({
            where: { id: recordId },
            include: { entrySession: { select: { startYear: true } } },
          });
          if (!student || student.status !== RecordStatus.APPROVED) {
            return null;
          }

          const rule =
            student.programmeId && student.entryModeId
              ? await tx.programmeEntryRule.findUnique({
                  where: {
                    programmeId_entryModeId: {
                      programmeId: student.programmeId,
                      entryModeId: student.entryModeId,
                    },
                  },
                })
              : null;

          const expiryYear = computeStudentCardExpiryYear({
            entrySessionStartYear: student.entrySession?.startYear,
            durationYears: rule?.durationYears,
          });

          const seq = await this.allocateNextSequence(tx, HolderType.STUDENT);
          return tx.idCard.create({
            data: {
              holderType: HolderType.STUDENT,
              studentId: student.id,
              cardNumber: formatCardNumber(HolderType.STUDENT, seq),
              token: nanoid(21),
              status: CardStatus.ACTIVE,
              issuedAt: this.clock.now(),
              expiryYear,
            },
          });
        }

        const existing = await tx.idCard.findFirst({
          where: {
            staffId: recordId,
            status: CardStatus.ACTIVE,
          },
        });
        if (existing) {
          return existing;
        }

        const staff = await tx.staff.findUnique({
          where: { id: recordId },
          select: { id: true, status: true },
        });
        if (!staff || staff.status !== RecordStatus.APPROVED) {
          return null;
        }

        const seq = await this.allocateNextSequence(tx, HolderType.STAFF);
        return tx.idCard.create({
          data: {
            holderType: HolderType.STAFF,
            staffId: staff.id,
            cardNumber: formatCardNumber(HolderType.STAFF, seq),
            token: nanoid(21),
            status: CardStatus.ACTIVE,
            issuedAt: this.clock.now(),
            expiryYear: null,
          },
        });
      },
      { maxWait: 10000, timeout: 15000 },
    );
  }

  async allocateNextSequence(
    tx: Prisma.TransactionClient,
    holderType: HolderType,
  ): Promise<number> {
    const prefix = holderType === HolderType.STUDENT ? 'UCS' : 'UCT';
    await tx.cardCounter.createMany({
      data: [{ prefix, lastValue: 0 }],
      skipDuplicates: true,
    });
    const updated = await tx.cardCounter.update({
      where: { prefix },
      data: { lastValue: { increment: 1 } },
      select: { lastValue: true },
    });
    return updated.lastValue;
  }

  async backfillMissingCards(): Promise<BackfillCardsResult> {
    let studentsIssued = 0;
    let staffIssued = 0;

    // Backfill APPROVED students that have no IdCard rows at all
    let studentCursor: string | undefined;
    while (true) {
      const batch = await this.prisma.student.findMany({
        where: {
          status: RecordStatus.APPROVED,
          idCards: { none: {} },
        },
        orderBy: { id: 'asc' },
        take: BACKFILL_CHUNK_SIZE,
        ...(studentCursor ? { cursor: { id: studentCursor }, skip: 1 } : {}),
        select: { id: true },
      });
      if (batch.length === 0) break;

      for (const st of batch) {
        const created = await this.issueActiveCardIfMissing(HolderType.STUDENT, st.id);
        if (created) studentsIssued += 1;
      }

      studentCursor = batch[batch.length - 1].id;
      if (batch.length < BACKFILL_CHUNK_SIZE) break;
    }

    // Backfill APPROVED staff that have no IdCard rows at all
    let staffCursor: string | undefined;
    while (true) {
      const batch = await this.prisma.staff.findMany({
        where: {
          status: RecordStatus.APPROVED,
          idCards: { none: {} },
        },
        orderBy: { id: 'asc' },
        take: BACKFILL_CHUNK_SIZE,
        ...(staffCursor ? { cursor: { id: staffCursor }, skip: 1 } : {}),
        select: { id: true },
      });
      if (batch.length === 0) break;

      for (const sf of batch) {
        const created = await this.issueActiveCardIfMissing(HolderType.STAFF, sf.id);
        if (created) staffIssued += 1;
      }

      staffCursor = batch[batch.length - 1].id;
      if (batch.length < BACKFILL_CHUNK_SIZE) break;
    }

    this.logger.log(
      `Card backfill complete [studentsIssued=${studentsIssued}, staffIssued=${staffIssued}]`,
    );

    return {
      studentsIssued,
      staffIssued,
      totalIssued: studentsIssued + staffIssued,
    };
  }
}
