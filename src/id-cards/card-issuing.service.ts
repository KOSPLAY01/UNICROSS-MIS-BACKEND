import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { nanoid } from 'nanoid';
import { ClockService } from '../common/clock/clock.service';
import { CardStatus, HolderType, IdCard, Prisma, RecordStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  RECORD_APPROVED_EVENT,
  RecordApprovedEventPayload,
  RECORDS_APPROVED_BATCH_EVENT,
  RecordsApprovedBatchEventPayload,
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

  @OnEvent(RECORDS_APPROVED_BATCH_EVENT)
  async handleRecordsApprovedBatch(payload: RecordsApprovedBatchEventPayload): Promise<void> {
    await this.issueActiveCardsBatchIfMissing(payload.holderType, payload.recordIds);
  }

  async issueActiveCardsBatchIfMissing(
    holderType: HolderType,
    recordIds: string[],
  ): Promise<number> {
    const uniqueIds = Array.from(new Set(recordIds));
    if (uniqueIds.length === 0) return 0;

    return this.prisma.$transaction(
      async (tx) => {
        const now = this.clock.now();

        if (holderType === HolderType.STUDENT) {
          const existing = await tx.idCard.findMany({
            where: {
              status: CardStatus.ACTIVE,
              studentId: { in: uniqueIds },
            },
            select: { studentId: true },
          });
          const existingSet = new Set(existing.map((e) => e.studentId).filter(Boolean));
          const missingIds = uniqueIds.filter((id) => !existingSet.has(id));
          if (missingIds.length === 0) return 0;

          const students = await tx.student.findMany({
            where: {
              id: { in: missingIds },
              status: RecordStatus.APPROVED,
            },
            select: {
              id: true,
              programmeId: true,
              entryModeId: true,
              entrySession: { select: { startYear: true } },
            },
          });
          if (students.length === 0) return 0;

          const progIds = Array.from(
            new Set(students.map((s) => s.programmeId).filter((v): v is string => Boolean(v))),
          );
          const rules =
            progIds.length > 0
              ? await tx.programmeEntryRule.findMany({
                  where: { programmeId: { in: progIds } },
                })
              : [];
          const ruleMap = new Map(rules.map((r) => [`${r.programmeId}:${r.entryModeId}`, r]));

          const startSeq = await this.allocateSequenceRange(
            tx,
            HolderType.STUDENT,
            students.length,
          );
          const data: Prisma.IdCardCreateManyInput[] = students.map((student, idx) => {
            const rule =
              student.programmeId && student.entryModeId
                ? ruleMap.get(`${student.programmeId}:${student.entryModeId}`)
                : undefined;
            const expiryYear = computeStudentCardExpiryYear({
              entrySessionStartYear: student.entrySession?.startYear,
              durationYears: rule?.durationYears,
            });
            return {
              holderType: HolderType.STUDENT,
              studentId: student.id,
              cardNumber: formatCardNumber(HolderType.STUDENT, startSeq + idx),
              token: nanoid(21),
              status: CardStatus.ACTIVE,
              issuedAt: now,
              expiryYear,
            };
          });

          await tx.idCard.createMany({ data });
          return data.length;
        }

        const existing = await tx.idCard.findMany({
          where: {
            status: CardStatus.ACTIVE,
            staffId: { in: uniqueIds },
          },
          select: { staffId: true },
        });
        const existingSet = new Set(existing.map((e) => e.staffId).filter(Boolean));
        const missingIds = uniqueIds.filter((id) => !existingSet.has(id));
        if (missingIds.length === 0) return 0;

        const staffList = await tx.staff.findMany({
          where: {
            id: { in: missingIds },
            status: RecordStatus.APPROVED,
          },
          select: { id: true },
        });
        if (staffList.length === 0) return 0;

        const startSeq = await this.allocateSequenceRange(tx, HolderType.STAFF, staffList.length);
        const data: Prisma.IdCardCreateManyInput[] = staffList.map((staff, idx) => ({
          holderType: HolderType.STAFF,
          staffId: staff.id,
          cardNumber: formatCardNumber(HolderType.STAFF, startSeq + idx),
          token: nanoid(21),
          status: CardStatus.ACTIVE,
          issuedAt: now,
          expiryYear: null,
        }));

        await tx.idCard.createMany({ data });
        return data.length;
      },
      { maxWait: 10000, timeout: 30000 },
    );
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
    return this.allocateSequenceRange(tx, holderType, 1);
  }

  async allocateSequenceRange(
    tx: Prisma.TransactionClient,
    holderType: HolderType,
    count: number,
  ): Promise<number> {
    const prefix = holderType === HolderType.STUDENT ? 'UCS' : 'UCT';
    await tx.cardCounter.createMany({
      data: [{ prefix, lastValue: 0 }],
      skipDuplicates: true,
    });
    const updated = await tx.cardCounter.update({
      where: { prefix },
      data: { lastValue: { increment: count } },
      select: { lastValue: true },
    });
    return updated.lastValue - count + 1;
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
