import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { nanoid } from 'nanoid';
import { ClockService } from '../common/clock/clock.service';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { buildPaginatedResult, PaginatedResult } from '../common/pagination/pagination.dto';
import { AppConfigService } from '../config/app-config.service';
import {
  CardStatus,
  HolderType,
  JobStatus,
  JobType,
  Prisma,
  RecordStatus,
  Role,
} from '../generated/prisma/client';
import { JobWakeService } from '../jobs/job-wake.service';
import { PrismaService } from '../prisma/prisma.service';
import { fromBloodGroupEnum } from '../records/blood-group.util';
import { StorageService } from '../storage/storage.service';
import { CardIssuingService } from './card-issuing.service';
import { CardPdfService, PrintableCardData } from './card-pdf.service';
import { buildHolderFullName, isCardExpired } from './card-status.util';
import {
  AdminIdCardViewDto,
  BatchSkippedCardDto,
  IdCardBatchDownloadDto,
  IdCardBatchViewDto,
  IdCardListQueryDto,
  IdCardPdfResponseDto,
  PrintBatchDto,
  ReissueCardDto,
  RevokeCardDto,
  VirtualIdCardDto,
} from './dto/id-cards.dto';
import { buildIdCardWhere } from './id-card-filters.util';
import { QrService } from './qr.service';

export const MAX_BATCH_PRINT_CARDS = 500;

export const CARD_HOLDER_INCLUDE = {
  student: {
    select: {
      id: true,
      matricNumber: true,
      firstName: true,
      middleName: true,
      lastName: true,
      phone: true,
      bloodGroup: true,
      photoKey: true,
      status: true,
      campus: { select: { id: true, name: true } },
      programme: { select: { id: true, name: true } },
    },
  },
  staff: {
    select: {
      id: true,
      computerNumber: true,
      firstName: true,
      otherNames: true,
      surname: true,
      phone: true,
      bloodGroup: true,
      photoKey: true,
      status: true,
      campus: { select: { id: true, name: true } },
      orgUnit: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.IdCardInclude;

type IdCardWithHolder = Prisma.IdCardGetPayload<{ include: typeof CARD_HOLDER_INCLUDE }>;

@Injectable()
export class IdCardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
    private readonly clock: ClockService,
    private readonly jobWake: JobWakeService,
    private readonly qrService: QrService,
    private readonly cardPdf: CardPdfService,
    private readonly cardIssuing: CardIssuingService,
  ) {}

  async getMyVirtualCard(user: AuthenticatedUser): Promise<VirtualIdCardDto> {
    if (user.role === Role.STUDENT) {
      if (!user.studentId) {
        throw new NotFoundException('Student profile not found');
      }
      const student = await this.prisma.student.findUnique({
        where: { id: user.studentId },
        include: {
          campus: { select: { name: true } },
          programme: { select: { name: true } },
        },
      });
      if (!student) throw new NotFoundException('Student profile not found');
      if (student.status !== RecordStatus.APPROVED) {
        throw new ForbiddenException('Virtual ID card is only available for APPROVED records');
      }

      const card =
        (await this.prisma.idCard.findFirst({
          where: { studentId: student.id, status: CardStatus.ACTIVE },
          orderBy: { issuedAt: 'desc' },
        })) ??
        (await this.prisma.idCard.findFirst({
          where: { studentId: student.id },
          orderBy: { issuedAt: 'desc' },
        }));

      if (!card) {
        throw new NotFoundException('No ID card has been issued yet');
      }

      const [qrSvg, photoUrl] = await Promise.all([
        this.qrService.generateSvg(card.token),
        student.photoKey
          ? this.storage.createPresignedGetUrl(
              student.photoKey,
              this.config.photoSignedUrlTtlSeconds,
            )
          : Promise.resolve(null),
      ]);

      const todayIso = this.clock.todayLagosIso();
      const status =
        card.status === CardStatus.ACTIVE && isCardExpired(card.expiryYear, todayIso)
          ? CardStatus.EXPIRED
          : card.status;
      const programmeName = student.programme?.name ?? '-';

      return {
        id: card.id,
        cardNumber: card.cardNumber,
        holderType: HolderType.STUDENT,
        status,
        name: buildHolderFullName([student.firstName, student.middleName, student.lastName]),
        programmeOrDepartment: programmeName,
        programme: programmeName,
        department: null,
        idNumber: student.matricNumber ?? '-',
        phone: student.phone,
        bloodGroup: fromBloodGroupEnum(student.bloodGroup),
        campus: student.campus?.name ?? null,
        expiryYear: card.expiryYear,
        qrSvg,
        photoUrl,
        issuedAt: card.issuedAt,
      };
    }

    if (!user.staffId) {
      throw new NotFoundException('Staff profile not found');
    }
    const staff = await this.prisma.staff.findUnique({
      where: { id: user.staffId },
      include: {
        campus: { select: { name: true } },
        orgUnit: { select: { name: true } },
      },
    });
    if (!staff) throw new NotFoundException('Staff profile not found');
    if (staff.status !== RecordStatus.APPROVED) {
      throw new ForbiddenException('Virtual ID card is only available for APPROVED records');
    }

    const card =
      (await this.prisma.idCard.findFirst({
        where: { staffId: staff.id, status: CardStatus.ACTIVE },
        orderBy: { issuedAt: 'desc' },
      })) ??
      (await this.prisma.idCard.findFirst({
        where: { staffId: staff.id },
        orderBy: { issuedAt: 'desc' },
      }));

    if (!card) {
      throw new NotFoundException('No ID card has been issued yet');
    }

    const [qrSvg, photoUrl] = await Promise.all([
      this.qrService.generateSvg(card.token),
      staff.photoKey
        ? this.storage.createPresignedGetUrl(staff.photoKey, this.config.photoSignedUrlTtlSeconds)
        : Promise.resolve(null),
    ]);
    const deptName = staff.orgUnit?.name ?? '-';

    return {
      id: card.id,
      cardNumber: card.cardNumber,
      holderType: HolderType.STAFF,
      status: card.status,
      name: buildHolderFullName([staff.firstName, staff.otherNames, staff.surname]),
      programmeOrDepartment: deptName,
      programme: null,
      department: deptName,
      idNumber: staff.computerNumber ?? '-',
      phone: staff.phone,
      bloodGroup: fromBloodGroupEnum(staff.bloodGroup),
      campus: staff.campus?.name ?? null,
      expiryYear: null,
      qrSvg,
      photoUrl,
      issuedAt: card.issuedAt,
    };
  }

  async listCards(query: IdCardListQueryDto): Promise<PaginatedResult<AdminIdCardViewDto>> {
    const where = buildIdCardWhere(query);
    const skip = (query.page - 1) * query.limit;

    const [rows, total] = await Promise.all([
      this.prisma.idCard.findMany({
        where,
        orderBy: [{ issuedAt: 'desc' }, { id: 'asc' }],
        skip,
        take: query.limit,
        include: CARD_HOLDER_INCLUDE,
      }),
      this.prisma.idCard.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map((r) => this.toAdminCardView(r)),
      total,
      query.page,
      query.limit,
    );
  }

  async generateSingleCardPdf(cardId: string, adminId: string): Promise<IdCardPdfResponseDto> {
    const card = await this.prisma.idCard.findUnique({
      where: { id: cardId },
      include: CARD_HOLDER_INCLUDE,
    });
    if (!card) {
      throw new NotFoundException('ID card not found');
    }
    if (card.status !== CardStatus.ACTIVE) {
      throw new ConflictException(`Cannot print ID card with status ${card.status}`);
    }

    const printable = this.extractPrintableData(card);
    if (!printable) {
      throw new ConflictException('Cannot print ID card: holder has no passport photo uploaded');
    }

    const pdfBytes = await this.cardPdf.renderSingleCardPdf(printable);
    const fileKey = `cards/single/${card.id}-${nanoid(6)}.pdf`;
    await this.storage.putObject(fileKey, Buffer.from(pdfBytes), 'application/pdf');

    await this.prisma.idCardPrint.create({
      data: {
        cardId: card.id,
        printedById: adminId,
        printedAt: this.clock.now(),
      },
    });

    const ttl = this.config.downloadSignedUrlTtlSeconds;
    const downloadUrl = await this.storage.createPresignedGetUrl(fileKey, ttl);

    return {
      cardId: card.id,
      cardNumber: card.cardNumber,
      downloadUrl,
      expiresInSeconds: ttl,
    };
  }

  async startBatchPrint(dto: PrintBatchDto, adminId: string): Promise<IdCardBatchViewDto> {
    if (!dto.ids && !dto.filter) {
      throw new BadRequestException('Either ids or filter must be provided');
    }
    if (dto.ids && dto.ids.length > MAX_BATCH_PRINT_CARDS) {
      throw new BadRequestException(`Batch print cannot exceed ${MAX_BATCH_PRINT_CARDS} cards`);
    }

    const baseFilter = dto.filter ?? {};
    const where: Prisma.IdCardWhereInput = {
      AND: [
        buildIdCardWhere(
          { ...baseFilter, status: baseFilter.status ?? CardStatus.ACTIVE },
          dto.ids,
        ),
      ],
    };

    const totalCount = await this.prisma.idCard.count({ where });
    if (totalCount === 0) {
      throw new BadRequestException('No matching active ID cards found to print');
    }
    if (totalCount > MAX_BATCH_PRINT_CARDS) {
      throw new BadRequestException(
        `Batch print is capped at ${MAX_BATCH_PRINT_CARDS} cards (${totalCount} matched); narrow your filters`,
      );
    }

    const batchId = crypto.randomUUID();
    const batch = await this.prisma.$transaction(async (tx) => {
      const job = await tx.job.create({
        data: {
          type: JobType.CARD_BATCH,
          status: JobStatus.PENDING,
          payload: {
            batchId,
            partKeys: [],
          },
          totalCount,
          createdById: adminId,
        },
      });
      return tx.idCardBatch.create({
        data: {
          id: batchId,
          filter: dto.filter ? (dto.filter as unknown as Prisma.InputJsonObject) : Prisma.JsonNull,
          ids: dto.ids ? dto.ids : Prisma.JsonNull,
          jobId: job.id,
          status: job.status,
          totalCount,
          processedCount: 0,
          skipped: [],
          requestedById: adminId,
        },
      });
    });

    this.jobWake.notify();
    return this.toBatchView(batch);
  }

  async getBatchStatus(batchId: string): Promise<IdCardBatchViewDto> {
    const batch = await this.prisma.idCardBatch.findUnique({ where: { id: batchId } });
    if (!batch) {
      throw new NotFoundException('ID card print batch not found');
    }
    return this.toBatchView(batch);
  }

  async getBatchDownloadUrl(batchId: string): Promise<IdCardBatchDownloadDto> {
    const batch = await this.prisma.idCardBatch.findUnique({ where: { id: batchId } });
    if (!batch) {
      throw new NotFoundException('ID card print batch not found');
    }
    if (batch.status !== 'DONE' || !batch.fileKey) {
      throw new ConflictException('ID card batch PDF is not ready yet');
    }

    const ttl = this.config.downloadSignedUrlTtlSeconds;
    const downloadUrl = await this.storage.createPresignedGetUrl(batch.fileKey, ttl);
    return {
      batchId: batch.id,
      downloadUrl,
      expiresInSeconds: ttl,
    };
  }

  async revokeCard(
    cardId: string,
    dto: RevokeCardDto,
    adminId: string,
  ): Promise<AdminIdCardViewDto> {
    const card = await this.prisma.idCard.findUnique({
      where: { id: cardId },
      include: CARD_HOLDER_INCLUDE,
    });
    if (!card) {
      throw new NotFoundException('ID card not found');
    }
    if (card.status === CardStatus.REVOKED || card.status === CardStatus.REPLACED) {
      throw new ConflictException(`ID card is already ${card.status}`);
    }

    const updated = await this.prisma.idCard.update({
      where: { id: cardId },
      data: {
        status: CardStatus.REVOKED,
        revokedAt: this.clock.now(),
        revokedReason: dto.reason.trim(),
        revokedById: adminId,
      },
      include: CARD_HOLDER_INCLUDE,
    });

    return this.toAdminCardView(updated);
  }

  async reissueCard(
    cardId: string,
    dto: ReissueCardDto,
    adminId: string,
  ): Promise<AdminIdCardViewDto> {
    const existing = await this.prisma.idCard.findUnique({
      where: { id: cardId },
      include: CARD_HOLDER_INCLUDE,
    });
    if (!existing) {
      throw new NotFoundException('ID card not found');
    }
    if (existing.status === CardStatus.REPLACED) {
      throw new ConflictException('An already REPLACED ID card cannot be reissued again');
    }

    const now = this.clock.now();
    const newCard = await this.prisma.$transaction(
      async (tx) => {
        const seq = await this.cardIssuing.allocateNextSequence(tx, existing.holderType);
        const prefix = existing.holderType === HolderType.STUDENT ? 'UCS' : 'UCT';
        const created = await tx.idCard.create({
          data: {
            holderType: existing.holderType,
            studentId: existing.studentId,
            staffId: existing.staffId,
            cardNumber: `${prefix}-${String(seq).padStart(6, '0')}`,
            token: nanoid(21),
            status: CardStatus.ACTIVE,
            issuedAt: now,
            expiryYear: existing.expiryYear,
          },
          include: CARD_HOLDER_INCLUDE,
        });

        await tx.idCard.update({
          where: { id: existing.id },
          data: {
            status: CardStatus.REPLACED,
            revokedAt: existing.revokedAt ?? now,
            revokedReason: dto.reason?.trim() || existing.revokedReason || 'Reissued by admin',
            revokedById: existing.revokedById ?? adminId,
            replacedById: created.id,
          },
        });

        return created;
      },
      { maxWait: 10000, timeout: 15000 },
    );

    return this.toAdminCardView(newCard);
  }

  extractPrintableData(card: IdCardWithHolder): PrintableCardData | null {
    if (card.holderType === HolderType.STUDENT && card.student) {
      if (!card.student.photoKey) return null;
      return {
        cardId: card.id,
        cardNumber: card.cardNumber,
        token: card.token,
        holderType: HolderType.STUDENT,
        fullName: buildHolderFullName([
          card.student.firstName,
          card.student.middleName,
          card.student.lastName,
        ]),
        programmeOrDepartment: card.student.programme?.name ?? '-',
        idNumber: card.student.matricNumber ?? '-',
        phone: card.student.phone ?? '-',
        bloodGroup: fromBloodGroupEnum(card.student.bloodGroup) ?? '-',
        campusName: card.student.campus?.name ?? 'UNICROSS',
        expiryYear: card.expiryYear,
        photoKey: card.student.photoKey,
      };
    }

    if (card.holderType === HolderType.STAFF && card.staff) {
      if (!card.staff.photoKey) return null;
      return {
        cardId: card.id,
        cardNumber: card.cardNumber,
        token: card.token,
        holderType: HolderType.STAFF,
        fullName: buildHolderFullName([
          card.staff.firstName,
          card.staff.otherNames,
          card.staff.surname,
        ]),
        programmeOrDepartment: card.staff.orgUnit?.name ?? '-',
        idNumber: card.staff.computerNumber ?? '-',
        phone: card.staff.phone ?? '-',
        bloodGroup: fromBloodGroupEnum(card.staff.bloodGroup) ?? '-',
        campusName: card.staff.campus?.name ?? 'UNICROSS',
        expiryYear: null,
        photoKey: card.staff.photoKey,
      };
    }

    return null;
  }

  private toAdminCardView(card: IdCardWithHolder): AdminIdCardViewDto {
    const isStudent = card.holderType === HolderType.STUDENT;
    const fullName = isStudent
      ? card.student
        ? buildHolderFullName([
            card.student.firstName,
            card.student.middleName,
            card.student.lastName,
          ])
        : null
      : card.staff
        ? buildHolderFullName([card.staff.firstName, card.staff.otherNames, card.staff.surname])
        : null;

    return {
      id: card.id,
      cardNumber: card.cardNumber,
      token: card.token,
      holderType: card.holderType,
      status: card.status,
      studentId: card.studentId,
      staffId: card.staffId,
      idNumber: isStudent
        ? (card.student?.matricNumber ?? null)
        : (card.staff?.computerNumber ?? null),
      fullName,
      programmeOrDepartment: isStudent
        ? (card.student?.programme?.name ?? null)
        : (card.staff?.orgUnit?.name ?? null),
      campusName: isStudent
        ? (card.student?.campus?.name ?? null)
        : (card.staff?.campus?.name ?? null),
      hasPhoto: Boolean(isStudent ? card.student?.photoKey : card.staff?.photoKey),
      expiryYear: card.expiryYear,
      issuedAt: card.issuedAt,
      revokedAt: card.revokedAt,
      revokedReason: card.revokedReason,
      replacedById: card.replacedById,
    };
  }

  private toBatchView(batch: {
    id: string;
    jobId: string | null;
    status: IdCardBatchViewDto['status'];
    totalCount: number;
    processedCount: number;
    skipped: Prisma.JsonValue;
    fileKey: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): IdCardBatchViewDto {
    const skipped: BatchSkippedCardDto[] = Array.isArray(batch.skipped)
      ? (batch.skipped as unknown as BatchSkippedCardDto[])
      : [];
    return {
      id: batch.id,
      jobId: batch.jobId,
      status: batch.status,
      totalCount: batch.totalCount,
      processedCount: batch.processedCount,
      skipped,
      fileKey: batch.fileKey,
      createdAt: batch.createdAt,
      updatedAt: batch.updatedAt,
    };
  }
}
