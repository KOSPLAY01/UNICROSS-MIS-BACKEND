import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { AuthService } from '../auth/auth.service';
import { ClockService } from '../common/clock/clock.service';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { AppConfigService } from '../config/app-config.service';
import { HolderType, RecordStatus, Role, VerificationPurpose } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateMyContactDto, UpdateMyProfileDto } from './dto/profile-inputs.dto';
import {
  ClaimVerifyDto,
  MyProfileResponseDto,
  PhotoConfirmDto,
  PhotoConfirmResponseDto,
  PhotoUploadUrlDto,
  PhotoUploadUrlResponseDto,
} from './dto/records-actions.dto';
import { isValidPhoneNumber, normalizePhoneNumber } from './level.util';
import { PhotoService } from './photo.service';
import {
  RecordSerializerService,
  STAFF_DETAIL_INCLUDE,
  STUDENT_DETAIL_INCLUDE,
} from './record-serializer.service';
import { RecordValidationService } from './record-validation.service';

const STUDENT_ONLY_FIELDS = [
  'matricNumber',
  'jambRegNo',
  'middleName',
  'lastName',
  'address',
  'maritalStatus',
  'programmeId',
  'entryModeId',
  'entrySessionId',
  'level',
  'guardians',
] as const;

const STAFF_ONLY_FIELDS = [
  'computerNumber',
  'otherNames',
  'surname',
  'dateOfBirth',
  'staffType',
  'categoryId',
  'orgUnitId',
  'rankId',
  'salaryStructure',
  'gradeLevel',
  'firstAppointmentDate',
  'confirmationDate',
  'presentRankDate',
  'areaOfSpecialization',
  'qualifications',
] as const;

@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly serializer: RecordSerializerService,
    private readonly validation: RecordValidationService,
    private readonly photoService: PhotoService,
    private readonly authService: AuthService,
    private readonly clock: ClockService,
    private readonly config: AppConfigService,
  ) {}

  async getMyProfile(user: AuthenticatedUser): Promise<MyProfileResponseDto> {
    const { holderType, recordId } = this.requireHolder(user);

    if (holderType === HolderType.STUDENT) {
      const student = await this.prisma.student.findUnique({
        where: { id: recordId },
        include: STUDENT_DETAIL_INCLUDE,
      });
      if (!student) throw new NotFoundException('Student record not found');
      return {
        type: 'STUDENT',
        student: await this.serializer.serializeStudent(student),
      };
    }

    const staff = await this.prisma.staff.findUnique({
      where: { id: recordId },
      include: STAFF_DETAIL_INCLUDE,
    });
    if (!staff) throw new NotFoundException('Staff record not found');
    return {
      type: 'STAFF',
      staff: await this.serializer.serializeStaff(staff),
    };
  }

  async saveDraft(user: AuthenticatedUser, dto: UpdateMyProfileDto): Promise<MyProfileResponseDto> {
    const { holderType, recordId } = this.requireHolder(user);
    this.assertAllowedRoleFields(holderType, dto);

    if (holderType === HolderType.STUDENT) {
      const existing = await this.prisma.student.findUnique({
        where: { id: recordId },
        include: STUDENT_DETAIL_INCLUDE,
      });
      if (!existing) throw new NotFoundException('Student record not found');
      this.assertEditableStatus(existing.status);

      const validated = await this.validation.validateStudent(dto, existing, 'draft');

      const updated = await this.prisma.$transaction(async (tx) => {
        if (validated.guardians !== undefined) {
          await tx.guardian.deleteMany({ where: { studentId: recordId } });
          if (validated.guardians.length > 0) {
            await tx.guardian.createMany({
              data: validated.guardians.map((g) => ({
                studentId: recordId,
                title: g.title ?? null,
                name: g.name,
                phone: g.phone,
                address: g.address,
                relationship: g.relationship,
              })),
            });
          }
        }

        return tx.student.update({
          where: { id: recordId },
          data: validated.data,
          include: STUDENT_DETAIL_INCLUDE,
        });
      });

      return {
        type: 'STUDENT',
        student: await this.serializer.serializeStudent(updated),
      };
    }

    const existing = await this.prisma.staff.findUnique({
      where: { id: recordId },
      include: STAFF_DETAIL_INCLUDE,
    });
    if (!existing) throw new NotFoundException('Staff record not found');
    this.assertEditableStatus(existing.status);

    const validated = await this.validation.validateStaff(dto, existing, 'draft');

    const updated = await this.prisma.$transaction(async (tx) => {
      if (validated.qualifications !== undefined) {
        await tx.staffQualification.deleteMany({ where: { staffId: recordId } });
        if (validated.qualifications.length > 0) {
          await tx.staffQualification.createMany({
            data: validated.qualifications.map((q) => ({
              staffId: recordId,
              degree: q.degree ?? null,
              field: q.field?.trim() ?? null,
              institution: q.institution?.trim() ?? null,
              year: q.year ?? null,
            })),
          });
        }
      }

      return tx.staff.update({
        where: { id: recordId },
        data: validated.data,
        include: STAFF_DETAIL_INCLUDE,
      });
    });

    return {
      type: 'STAFF',
      staff: await this.serializer.serializeStaff(updated),
    };
  }

  async submitProfile(user: AuthenticatedUser): Promise<MyProfileResponseDto> {
    const { holderType, recordId } = this.requireHolder(user);
    const now = this.clock.now();

    if (holderType === HolderType.STUDENT) {
      const existing = await this.prisma.student.findUnique({
        where: { id: recordId },
        include: STUDENT_DETAIL_INCLUDE,
      });
      if (!existing) throw new NotFoundException('Student record not found');
      this.assertEditableStatus(existing.status);

      const validated = await this.validation.validateStudent({}, existing, 'submit');
      const updated = await this.prisma.student.update({
        where: { id: recordId },
        data: {
          ...validated.data,
          status: RecordStatus.PENDING,
          submittedAt: now,
          returnReason: null,
        },
        include: STUDENT_DETAIL_INCLUDE,
      });

      return {
        type: 'STUDENT',
        student: await this.serializer.serializeStudent(updated),
      };
    }

    const existing = await this.prisma.staff.findUnique({
      where: { id: recordId },
      include: STAFF_DETAIL_INCLUDE,
    });
    if (!existing) throw new NotFoundException('Staff record not found');
    this.assertEditableStatus(existing.status);

    const validated = await this.validation.validateStaff({}, existing, 'submit');
    const updated = await this.prisma.staff.update({
      where: { id: recordId },
      data: {
        ...validated.data,
        status: RecordStatus.PENDING,
        submittedAt: now,
        returnReason: null,
      },
      include: STAFF_DETAIL_INCLUDE,
    });

    return {
      type: 'STAFF',
      staff: await this.serializer.serializeStaff(updated),
    };
  }

  async updateContact(
    user: AuthenticatedUser,
    dto: UpdateMyContactDto,
  ): Promise<MyProfileResponseDto> {
    if (dto.phone === undefined && dto.address === undefined) {
      throw new BadRequestException('Provide phone and/or address to update');
    }

    const { holderType, recordId } = this.requireHolder(user);

    let normalizedPhone: string | undefined = undefined;
    if (dto.phone !== undefined) {
      if (!isValidPhoneNumber(dto.phone)) {
        throw new BadRequestException('phone must be a valid phone number');
      }
      normalizedPhone = normalizePhoneNumber(dto.phone);
    }

    if (holderType === HolderType.STUDENT) {
      const existing = await this.prisma.student.findUnique({
        where: { id: recordId },
        select: { status: true },
      });
      if (!existing) throw new NotFoundException('Student record not found');
      if (existing.status !== RecordStatus.APPROVED) {
        throw new ConflictException('Contact details can only be updated after approval');
      }

      const updated = await this.prisma.student.update({
        where: { id: recordId },
        data: {
          ...(normalizedPhone !== undefined ? { phone: normalizedPhone } : {}),
          ...(dto.address !== undefined ? { address: dto.address.trim() } : {}),
        },
        include: STUDENT_DETAIL_INCLUDE,
      });

      return {
        type: 'STUDENT',
        student: await this.serializer.serializeStudent(updated),
      };
    }

    if (dto.address !== undefined) {
      throw new BadRequestException('Staff records do not support an address field');
    }

    const existing = await this.prisma.staff.findUnique({
      where: { id: recordId },
      select: { status: true },
    });
    if (!existing) throw new NotFoundException('Staff record not found');
    if (existing.status !== RecordStatus.APPROVED) {
      throw new ConflictException('Contact details can only be updated after approval');
    }

    const updated = await this.prisma.staff.update({
      where: { id: recordId },
      data: {
        ...(normalizedPhone !== undefined ? { phone: normalizedPhone } : {}),
      },
      include: STAFF_DETAIL_INCLUDE,
    });

    return {
      type: 'STAFF',
      staff: await this.serializer.serializeStaff(updated),
    };
  }

  issuePhotoUploadUrl(
    user: AuthenticatedUser,
    dto: PhotoUploadUrlDto,
  ): Promise<PhotoUploadUrlResponseDto> {
    const { holderType, recordId } = this.requireHolder(user);
    return this.photoService.issueUploadUrl({ holderType, recordId, dto, isAdmin: false });
  }

  confirmPhotoUpload(
    user: AuthenticatedUser,
    dto: PhotoConfirmDto,
  ): Promise<PhotoConfirmResponseDto> {
    const { holderType, recordId } = this.requireHolder(user);
    return this.photoService.confirmUpload({
      holderType,
      recordId,
      key: dto.key,
      isAdmin: false,
    });
  }

  deletePhoto(user: AuthenticatedUser): Promise<{ message: string }> {
    const { holderType, recordId } = this.requireHolder(user);
    return this.photoService.deleteOwnerPhoto(holderType, recordId);
  }

  async requestClaim(user: AuthenticatedUser, rawIdNumber: string): Promise<{ message: string }> {
    const { holderType, recordId } = this.requireHolder(user);
    const idNumber = rawIdNumber.trim().toUpperCase();
    const generic = {
      message:
        'If an eligible unclaimed record matches that ID number, a verification code has been sent to its email address.',
    };

    const currentStatus =
      holderType === HolderType.STUDENT
        ? (
            await this.prisma.student.findUnique({
              where: { id: recordId },
              select: { status: true },
            })
          )?.status
        : (
            await this.prisma.staff.findUnique({
              where: { id: recordId },
              select: { status: true },
            })
          )?.status;

    if (currentStatus !== RecordStatus.DRAFT) {
      this.dummyWork(idNumber);
      return generic;
    }

    if (holderType === HolderType.STUDENT) {
      const target = await this.prisma.student.findFirst({
        where: { matricNumber: { equals: idNumber, mode: 'insensitive' } },
        select: {
          importSource: true,
          email: true,
          user: { select: { id: true } },
        },
      });
      if (!target || !target.importSource || target.user || !target.email) {
        this.dummyWork(idNumber);
        return generic;
      }

      await this.authService.issueAndSendCode(
        user.id,
        target.email,
        VerificationPurpose.CLAIM,
        idNumber,
      );
      return generic;
    }

    const target = await this.prisma.staff.findFirst({
      where: { computerNumber: { equals: idNumber, mode: 'insensitive' } },
      select: {
        importSource: true,
        email: true,
        user: { select: { id: true } },
      },
    });
    if (!target || !target.importSource || target.user || !target.email) {
      this.dummyWork(idNumber);
      return generic;
    }

    await this.authService.issueAndSendCode(
      user.id,
      target.email,
      VerificationPurpose.CLAIM,
      idNumber,
    );
    return generic;
  }

  async verifyClaim(user: AuthenticatedUser, dto: ClaimVerifyDto): Promise<MyProfileResponseDto> {
    const { holderType, recordId } = this.requireHolder(user);
    const idNumber = dto.idNumber.trim().toUpperCase();

    await this.authService.verifyCodeForUser(
      user.id,
      VerificationPurpose.CLAIM,
      dto.code,
      idNumber,
    );

    if (holderType === HolderType.STUDENT) {
      const claimed = await this.prisma.$transaction(async (tx) => {
        const draft = await tx.student.findUnique({
          where: { id: recordId },
          select: { id: true, status: true },
        });
        if (!draft || draft.status !== RecordStatus.DRAFT) {
          throw new ConflictException(
            'Only users with a DRAFT profile can claim an imported record',
          );
        }

        const imported = await tx.student.findFirst({
          where: {
            matricNumber: { equals: idNumber, mode: 'insensitive' },
            importSource: true,
          },
          include: { user: { select: { id: true } } },
        });
        if (!imported || imported.user) {
          throw new ConflictException('Record is no longer available to claim');
        }

        await tx.user.update({
          where: { id: user.id },
          data: { studentId: imported.id },
        });

        await tx.student.delete({ where: { id: draft.id } });

        return tx.student.findUniqueOrThrow({
          where: { id: imported.id },
          include: STUDENT_DETAIL_INCLUDE,
        });
      });

      return {
        type: 'STUDENT',
        student: await this.serializer.serializeStudent(claimed),
      };
    }

    const claimed = await this.prisma.$transaction(async (tx) => {
      const draft = await tx.staff.findUnique({
        where: { id: recordId },
        select: { id: true, status: true },
      });
      if (!draft || draft.status !== RecordStatus.DRAFT) {
        throw new ConflictException('Only users with a DRAFT profile can claim an imported record');
      }

      const imported = await tx.staff.findFirst({
        where: {
          computerNumber: { equals: idNumber, mode: 'insensitive' },
          importSource: true,
        },
        include: { user: { select: { id: true } } },
      });
      if (!imported || imported.user) {
        throw new ConflictException('Record is no longer available to claim');
      }

      await tx.user.update({
        where: { id: user.id },
        data: { staffId: imported.id },
      });

      await tx.staff.delete({ where: { id: draft.id } });

      return tx.staff.findUniqueOrThrow({
        where: { id: imported.id },
        include: STAFF_DETAIL_INCLUDE,
      });
    });

    return {
      type: 'STAFF',
      staff: await this.serializer.serializeStaff(claimed),
    };
  }

  private requireHolder(user: AuthenticatedUser): { holderType: HolderType; recordId: string } {
    if (user.role === Role.STUDENT && user.studentId) {
      return { holderType: HolderType.STUDENT, recordId: user.studentId };
    }
    if (user.role === Role.STAFF && user.staffId) {
      return { holderType: HolderType.STAFF, recordId: user.staffId };
    }
    throw new BadRequestException('Authenticated user does not own a student or staff record');
  }

  private assertEditableStatus(status: RecordStatus): void {
    if (status !== RecordStatus.DRAFT && status !== RecordStatus.RETURNED) {
      throw new ConflictException(`Record cannot be edited or submitted in status ${status}`);
    }
  }

  private assertAllowedRoleFields(holderType: HolderType, dto: UpdateMyProfileDto): void {
    const disallowed = holderType === HolderType.STUDENT ? STAFF_ONLY_FIELDS : STUDENT_ONLY_FIELDS;
    const found = disallowed.filter((field) => dto[field] !== undefined);
    if (found.length > 0) {
      throw new BadRequestException(
        `Fields not valid for ${holderType} profile: ${found.join(', ')}`,
      );
    }
  }

  private dummyWork(value: string): void {
    crypto.createHmac('sha256', this.config.codeHmacSecret).update(value).digest('hex');
  }
}
