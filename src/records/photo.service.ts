import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { nanoid } from 'nanoid';
import sharp from 'sharp';
import { AppConfigService } from '../config/app-config.service';
import { HolderType, RecordStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import {
  MAX_PHOTO_SIZE_BYTES,
  PhotoConfirmResponseDto,
  PhotoUploadUrlDto,
  PhotoUploadUrlResponseDto,
} from './dto/records-actions.dto';

const MIN_PHOTO_WIDTH = 600;
const MIN_PHOTO_HEIGHT = 750;
const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp']);

@Injectable()
export class PhotoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
  ) {}

  async issueUploadUrl(params: {
    holderType: HolderType;
    recordId: string;
    dto: PhotoUploadUrlDto;
    isAdmin: boolean;
  }): Promise<PhotoUploadUrlResponseDto> {
    const record = await this.findHolderRecord(params.holderType, params.recordId);
    if (!params.isAdmin) {
      this.assertOwnerCanModifyPhoto(record.status, record.photoKey);
    }

    const key = `tmp/photos/${params.holderType}/${params.recordId}/${nanoid(16)}.bin`;
    const expiresInSeconds = this.config.photoSignedUrlTtlSeconds;
    const uploadUrl = await this.storage.createPresignedPutUrl(
      key,
      params.dto.contentType,
      expiresInSeconds,
    );

    return { uploadUrl, key, expiresInSeconds };
  }

  async confirmUpload(params: {
    holderType: HolderType;
    recordId: string;
    key: string;
    isAdmin: boolean;
  }): Promise<PhotoConfirmResponseDto> {
    const expectedPrefix = `tmp/photos/${params.holderType}/${params.recordId}/`;
    if (params.key.includes('..') || !params.key.startsWith('tmp/photos/')) {
      throw new BadRequestException('Invalid temporary photo key');
    }
    if (!params.key.startsWith(expectedPrefix)) {
      throw new ForbiddenException('You can only confirm a photo uploaded for your own record');
    }

    const record = await this.findHolderRecord(params.holderType, params.recordId);
    if (!params.isAdmin) {
      this.assertOwnerCanModifyPhoto(record.status, record.photoKey);
    }

    const head = await this.storage.headObject(params.key);
    if (!head) {
      throw new NotFoundException('Uploaded photo object not found in storage');
    }
    if (head.contentLength !== undefined && head.contentLength > MAX_PHOTO_SIZE_BYTES) {
      await this.storage.deleteObject(params.key).catch(() => undefined);
      throw new BadRequestException('Photo exceeds maximum size of 2 MB');
    }

    const rawBuffer = await this.storage.getObjectBuffer(params.key);
    if (rawBuffer.length === 0 || rawBuffer.length > MAX_PHOTO_SIZE_BYTES) {
      await this.storage.deleteObject(params.key).catch(() => undefined);
      throw new BadRequestException('Photo exceeds maximum size of 2 MB');
    }

    let cleanBuffer: Buffer;
    try {
      const image = sharp(rawBuffer, { limitInputPixels: 25_000_000 });
      const meta = await image.metadata();
      if (!meta.format || !ALLOWED_SHARP_FORMATS.has(meta.format)) {
        throw new BadRequestException('Photo must be a valid JPEG, PNG, or WebP image');
      }
      const width = meta.width ?? 0;
      const height = meta.height ?? 0;
      if (width < MIN_PHOTO_WIDTH || height < MIN_PHOTO_HEIGHT) {
        throw new BadRequestException(
          `Photo dimensions must be at least ${MIN_PHOTO_WIDTH}x${MIN_PHOTO_HEIGHT} pixels`,
        );
      }

      // .rotate() normalizes EXIF orientation and omitting .keepExif() strips all EXIF metadata
      cleanBuffer = await sharp(rawBuffer, { limitInputPixels: 25_000_000 })
        .rotate()
        .jpeg({ quality: 90 })
        .toBuffer();
    } catch (err) {
      if (err instanceof BadRequestException) {
        throw err;
      }
      throw new BadRequestException('Invalid or corrupted image file');
    }

    const stableKey = `photos/${params.holderType}/${params.recordId}/${nanoid(16)}.jpg`;
    await this.storage.putObject(stableKey, cleanBuffer, 'image/jpeg');

    if (params.holderType === HolderType.STUDENT) {
      await this.prisma.student.update({
        where: { id: params.recordId },
        data: { photoKey: stableKey },
      });
    } else {
      await this.prisma.staff.update({
        where: { id: params.recordId },
        data: { photoKey: stableKey },
      });
    }

    await this.storage.deleteObject(params.key).catch(() => undefined);
    if (record.photoKey && record.photoKey !== stableKey) {
      await this.storage.deleteObject(record.photoKey).catch(() => undefined);
    }

    const photoUrl = await this.storage.createPresignedGetUrl(
      stableKey,
      this.config.photoSignedUrlTtlSeconds,
    );

    return { photoKey: stableKey, photoUrl };
  }

  async deleteOwnerPhoto(holderType: HolderType, recordId: string): Promise<{ message: string }> {
    const record = await this.findHolderRecord(holderType, recordId);
    if (record.status !== RecordStatus.DRAFT && record.status !== RecordStatus.RETURNED) {
      throw new ConflictException('Photo can only be deleted while record is DRAFT or RETURNED');
    }

    if (record.photoKey) {
      if (holderType === HolderType.STUDENT) {
        await this.prisma.student.update({
          where: { id: recordId },
          data: { photoKey: null },
        });
      } else {
        await this.prisma.staff.update({
          where: { id: recordId },
          data: { photoKey: null },
        });
      }
      await this.storage.deleteObject(record.photoKey).catch(() => undefined);
    }

    return { message: 'Photo deleted' };
  }

  private assertOwnerCanModifyPhoto(status: RecordStatus, existingPhotoKey: string | null): void {
    const canModify =
      status === RecordStatus.DRAFT ||
      status === RecordStatus.RETURNED ||
      (status === RecordStatus.APPROVED && !existingPhotoKey);

    if (!canModify) {
      throw new ConflictException(
        'Photo can only be changed while DRAFT, RETURNED, or APPROVED without an existing photo',
      );
    }
  }

  private async findHolderRecord(
    holderType: HolderType,
    recordId: string,
  ): Promise<{ id: string; status: RecordStatus; photoKey: string | null }> {
    const record =
      holderType === HolderType.STUDENT
        ? await this.prisma.student.findUnique({
            where: { id: recordId },
            select: { id: true, status: true, photoKey: true },
          })
        : await this.prisma.staff.findUnique({
            where: { id: recordId },
            select: { id: true, status: true, photoKey: true },
          });

    if (!record) {
      throw new NotFoundException(`${holderType} record not found`);
    }
    return record;
  }
}
