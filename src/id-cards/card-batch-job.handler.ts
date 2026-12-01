import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import { nanoid } from 'nanoid';
import * as os from 'os';
import * as path from 'path';
import { ClockService } from '../common/clock/clock.service';
import { CardStatus, Job, JobStatus, JobType, Prisma } from '../generated/prisma/client';
import { JobChunkContext, JobChunkResult, JobHandler } from '../jobs/job-handler.interface';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { CardPdfService, PrintableCardData } from './card-pdf.service';
import { BatchSkippedCardDto, IdCardBatchFilterDto } from './dto/id-cards.dto';
import { buildIdCardWhere } from './id-card-filters.util';
import { CARD_HOLDER_INCLUDE, IdCardsService } from './id-cards.service';

const CARD_BATCH_CHUNK_SIZE = 25;

interface CardBatchJobPayload {
  batchId: string;
  partKeys?: string[];
}

@Injectable()
export class CardBatchJobHandler implements JobHandler {
  readonly type = JobType.CARD_BATCH;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly clock: ClockService,
    private readonly cardPdf: CardPdfService,
    private readonly idCardsService: IdCardsService,
  ) {}

  async processChunk(job: Job, _context: JobChunkContext): Promise<JobChunkResult> {
    const payload = (job.payload ?? {}) as unknown as CardBatchJobPayload;
    const batch = await this.prisma.idCardBatch.findUnique({
      where: { id: payload.batchId },
    });
    if (!batch) {
      throw new Error(`IdCardBatch ${payload.batchId} not found`);
    }

    const partKeys = [...(payload.partKeys ?? [])];
    const existingSkipped: BatchSkippedCardDto[] = Array.isArray(batch.skipped)
      ? (batch.skipped as unknown as BatchSkippedCardDto[])
      : [];

    const filterObj = (batch.filter ?? {}) as Partial<IdCardBatchFilterDto>;
    const idsList = Array.isArray(batch.ids) ? (batch.ids as string[]) : null;
    const where: Prisma.IdCardWhereInput = buildIdCardWhere(
      { ...filterObj, status: filterObj.status ?? CardStatus.ACTIVE },
      idsList,
    );

    const chunk = await this.prisma.idCard.findMany({
      where,
      orderBy: { id: 'asc' },
      take: CARD_BATCH_CHUNK_SIZE,
      ...(job.cursor ? { cursor: { id: job.cursor }, skip: 1 } : {}),
      include: CARD_HOLDER_INCLUDE,
    });

    if (chunk.length > 0) {
      const printable: PrintableCardData[] = [];
      const newSkipped: BatchSkippedCardDto[] = [];

      for (const card of chunk) {
        const data = this.idCardsService.extractPrintableData(card);
        if (!data) {
          newSkipped.push({
            cardId: card.id,
            cardNumber: card.cardNumber,
            reason: 'Missing passport photo',
          });
          continue;
        }
        printable.push(data);
      }

      if (printable.length > 0) {
        const partBytes = await this.cardPdf.renderBatchChunkPdf(printable);
        const partKey = `tmp/cards/batches/${batch.id}/part-${partKeys.length}.pdf`;
        await this.storage.putObject(partKey, Buffer.from(partBytes), 'application/pdf');
        partKeys.push(partKey);
      }

      const now = this.clock.now();
      const mergedSkipped = [...existingSkipped, ...newSkipped];
      const nextProcessed = Math.min(batch.totalCount, batch.processedCount + chunk.length);

      await this.prisma.$transaction(async (tx) => {
        if (printable.length > 0) {
          await tx.idCardPrint.createMany({
            data: printable.map((p) => ({
              cardId: p.cardId,
              printedById: batch.requestedById,
              batchId: batch.id,
              printedAt: now,
            })),
          });
        }
        await tx.idCardBatch.update({
          where: { id: batch.id },
          data: {
            status: JobStatus.RUNNING,
            processedCount: nextProcessed,
            skipped: mergedSkipped as unknown as Prisma.InputJsonValue,
          },
        });
      });

      const lastId = chunk[chunk.length - 1].id;
      if (chunk.length === CARD_BATCH_CHUNK_SIZE && nextProcessed < batch.totalCount) {
        return {
          done: false,
          cursor: lastId,
          processedCount: nextProcessed,
          totalCount: batch.totalCount,
          payloadPatch: { partKeys },
        };
      }
    }

    // All chunks rendered -> merge partial PDFs to final S3 file and clean up temps
    if (partKeys.length === 0) {
      const latestBatch = await this.prisma.idCardBatch.update({
        where: { id: batch.id },
        data: {
          status: JobStatus.DONE,
          fileKey: null,
        },
      });
      return {
        done: true,
        resultFileKey: null,
        processedCount: latestBatch.processedCount,
        totalCount: latestBatch.totalCount,
        payloadPatch: { partKeys: [] },
      };
    }

    const tmpOut = path.join(os.tmpdir(), `unicross-card-batch-${batch.id}-${nanoid(6)}.pdf`);
    const finalKey = `cards/batches/${batch.id}.pdf`;

    try {
      await this.cardPdf.mergePdfStreamsToFile(partKeys, tmpOut);
      const stream = fs.createReadStream(tmpOut);
      await this.storage.putObject(finalKey, stream, 'application/pdf');

      const latestBatch = await this.prisma.idCardBatch.update({
        where: { id: batch.id },
        data: {
          status: JobStatus.DONE,
          fileKey: finalKey,
        },
      });

      return {
        done: true,
        resultFileKey: finalKey,
        processedCount: latestBatch.processedCount,
        totalCount: latestBatch.totalCount,
        payloadPatch: { partKeys: [] },
      };
    } finally {
      await fs.promises.unlink(tmpOut).catch(() => undefined);
      for (const pk of partKeys) {
        await this.storage.deleteObject(pk).catch(() => undefined);
      }
    }
  }
}
