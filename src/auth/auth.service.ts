import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import { ClockService } from '../common/clock/clock.service';
import { AppConfigService } from '../config/app-config.service';
import { RecordStatus, Role, VerificationPurpose } from '../generated/prisma/client';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  AuthMeResponseDto,
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  LoginResponseDto,
  MessageResponseDto,
  RefreshResponseDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';

export const REFRESH_COOKIE_NAME = 'refresh_token';
const CODE_EXPIRY_MINUTES = 10;
const CODE_MAX_ATTEMPTS = 5;
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCKOUT_MINUTES = 15;
const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$dW5pY3Jvc3NkdW1teXNhbHQ$9H7v6v+M1zQ6P9+n8y+Q4K7n2h3v6m1q+8B4v7m2x9E';

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: AppConfigService,
    private readonly clock: ClockService,
    private readonly mail: MailService,
  ) {}

  async register(dto: RegisterDto): Promise<MessageResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const genericMessage = {
      message: 'Registration received. Please check your email for a verification code.',
    };

    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, emailVerifiedAt: true },
    });

    if (existing) {
      if (!existing.emailVerifiedAt) {
        await this.issueAndSendCode(existing.id, existing.email, VerificationPurpose.EMAIL_VERIFY);
      } else {
        // Constant-time mitigation so existing verified emails match new registration timing
        await argon2.hash(dto.password);
      }
      return genericMessage;
    }

    const passwordHash = await argon2.hash(dto.password);
    const now = this.clock.now();
    const role = dto.type === 'student' ? Role.STUDENT : Role.STAFF;

    const createdUser = await this.prisma.$transaction(async (tx) => {
      if (role === Role.STUDENT) {
        const student = await tx.student.create({
          data: {
            email,
            phone: dto.phone,
            status: RecordStatus.DRAFT,
          },
          select: { id: true },
        });

        return tx.user.create({
          data: {
            email,
            passwordHash,
            role,
            consentAcceptedAt: now,
            studentId: student.id,
          },
          select: { id: true, email: true },
        });
      }

      const staff = await tx.staff.create({
        data: {
          email,
          phone: dto.phone,
          status: RecordStatus.DRAFT,
        },
        select: { id: true },
      });

      return tx.user.create({
        data: {
          email,
          passwordHash,
          role,
          consentAcceptedAt: now,
          staffId: staff.id,
        },
        select: { id: true, email: true },
      });
    });

    await this.issueAndSendCode(
      createdUser.id,
      createdUser.email,
      VerificationPurpose.EMAIL_VERIFY,
    );
    return genericMessage;
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<MessageResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, emailVerifiedAt: true },
    });

    if (!user) {
      throw new BadRequestException('Invalid verification code');
    }

    await this.verifyCodeForUser(user.id, VerificationPurpose.EMAIL_VERIFY, dto.code);

    if (!user.emailVerifiedAt) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: this.clock.now() },
      });
    }

    return { message: 'Email verified successfully' };
  }

  async login(
    dto: LoginDto,
    meta: RequestMeta,
  ): Promise<{ response: LoginResponseDto; refreshToken: string }> {
    const email = dto.email.trim().toLowerCase();
    const now = this.clock.now();

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      await argon2.verify(DUMMY_ARGON2_HASH, dto.password).catch(() => false);
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      throw new HttpException(
        'Account temporarily locked due to repeated failed login attempts',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const passwordMatches = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordMatches) {
      const nextFailures = user.failedLoginAttempts + 1;
      const shouldLock = nextFailures >= LOGIN_MAX_FAILURES;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextFailures,
          lockedUntil: shouldLock
            ? new Date(now.getTime() + LOGIN_LOCKOUT_MINUTES * 60 * 1000)
            : null,
        },
      });

      if (shouldLock) {
        throw new HttpException(
          'Account temporarily locked due to repeated failed login attempts',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.emailVerifiedAt) {
      throw new UnauthorizedException('Please verify your email address before logging in');
    }

    if (user.failedLoginAttempts > 0 || user.lockedUntil !== null) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });
    }

    const accessToken = await this.signAccessToken(user.id, user.email, user.role);
    const refreshToken = await this.createRefreshTokenFamily(user.id, meta);
    const me = await this.getMe(user.id);

    return {
      response: {
        accessToken,
        expiresIn: this.accessExpiresInSeconds(),
        user: me,
      },
      refreshToken,
    };
  }

  async refresh(
    rawRefreshToken: string | undefined,
    meta: RequestMeta,
  ): Promise<{ response: RefreshResponseDto; refreshToken: string }> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Missing refresh token');
    }

    const tokenHash = this.hashToken(rawRefreshToken);
    const now = this.clock.now();

    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: { id: true, email: true, role: true, emailVerifiedAt: true },
        },
      },
    });

    if (!existing) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (existing.revokedAt !== null) {
      await this.prisma.refreshToken.updateMany({
        where: {
          familyId: existing.familyId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      throw new UnauthorizedException('Refresh token reuse detected; session revoked');
    }

    if (existing.expiresAt <= now) {
      await this.prisma.refreshToken.update({
        where: { id: existing.id },
        data: { revokedAt: now },
      });
      throw new UnauthorizedException('Refresh token expired');
    }

    if (!existing.user.emailVerifiedAt) {
      throw new UnauthorizedException('User account is not verified');
    }

    const nextRawToken = this.generateOpaqueToken();
    const nextTokenHash = this.hashToken(nextRawToken);
    const nextExpiresAt = new Date(
      now.getTime() + this.config.jwtRefreshTtlDays * 24 * 60 * 60 * 1000,
    );

    await this.prisma.$transaction(async (tx) => {
      const created = await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          familyId: existing.familyId,
          tokenHash: nextTokenHash,
          expiresAt: nextExpiresAt,
          ip: meta.ip ?? null,
          userAgent: meta.userAgent ?? null,
        },
        select: { id: true },
      });

      await tx.refreshToken.update({
        where: { id: existing.id },
        data: {
          revokedAt: now,
          replacedById: created.id,
        },
      });
    });

    const accessToken = await this.signAccessToken(
      existing.user.id,
      existing.user.email,
      existing.user.role,
    );

    return {
      response: {
        accessToken,
        expiresIn: this.accessExpiresInSeconds(),
      },
      refreshToken: nextRawToken,
    };
  }

  async logout(userId: string, rawRefreshToken: string | undefined): Promise<MessageResponseDto> {
    const now = this.clock.now();

    if (rawRefreshToken) {
      const tokenHash = this.hashToken(rawRefreshToken);
      const tokenRow = await this.prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { familyId: true, userId: true },
      });

      if (tokenRow && tokenRow.userId === userId) {
        await this.prisma.refreshToken.updateMany({
          where: { familyId: tokenRow.familyId, revokedAt: null },
          data: { revokedAt: now },
        });
      }
    } else {
      await this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
    }

    return { message: 'Logged out successfully' };
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<MessageResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const generic = {
      message: 'If an account with that email exists, a password reset code has been sent.',
    };

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true },
    });

    if (user) {
      await this.issueAndSendCode(user.id, user.email, VerificationPurpose.PASSWORD_RESET);
    } else {
      // Balance timing when email does not exist
      this.hashToken(this.generateOtp());
    }

    return generic;
  }

  async resetPassword(dto: ResetPasswordDto): Promise<MessageResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (!user) {
      throw new BadRequestException('Invalid reset code');
    }

    await this.verifyCodeForUser(user.id, VerificationPurpose.PASSWORD_RESET, dto.code);

    const passwordHash = await argon2.hash(dto.newPassword);
    const now = this.clock.now();

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      });

      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    return { message: 'Password reset successfully' };
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<MessageResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, passwordHash: true },
    });

    if (!user) {
      throw new UnauthorizedException('Account not found');
    }

    const matches = await argon2.verify(user.passwordHash, dto.currentPassword);
    if (!matches) {
      throw new BadRequestException('Current password is incorrect');
    }

    const passwordHash = await argon2.hash(dto.newPassword);
    const now = this.clock.now();

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash },
      });
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
    });

    return { message: 'Password changed successfully' };
  }

  async getMe(userId: string): Promise<AuthMeResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        emailVerifiedAt: true,
        student: { select: { id: true, status: true } },
        staff: { select: { id: true, status: true } },
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    let recordType: 'STUDENT' | 'STAFF' | null = null;
    let recordId: string | null = null;
    let recordStatus: RecordStatus | null = null;

    if (user.student) {
      recordType = 'STUDENT';
      recordId = user.student.id;
      recordStatus = user.student.status;
    } else if (user.staff) {
      recordType = 'STAFF';
      recordId = user.staff.id;
      recordStatus = user.staff.status;
    }

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      emailVerifiedAt: user.emailVerifiedAt,
      recordType,
      recordId,
      recordStatus,
    };
  }

  async issueAndSendCode(
    userId: string,
    email: string,
    purpose: VerificationPurpose,
    targetIdNumber?: string,
  ): Promise<void> {
    const code = this.generateOtp();
    const codeHash = this.hashToken(code);
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + CODE_EXPIRY_MINUTES * 60 * 1000);

    await this.prisma.$transaction(async (tx) => {
      await tx.verificationCode.updateMany({
        where: {
          userId,
          purpose,
          verifiedAt: null,
        },
        data: {
          verifiedAt: now,
        },
      });

      await tx.verificationCode.create({
        data: {
          userId,
          purpose,
          targetIdNumber: targetIdNumber ?? null,
          codeHash,
          expiresAt,
        },
      });
    });

    await this.mail.sendVerificationCode({
      to: email,
      code,
      purpose,
      expiresMinutes: CODE_EXPIRY_MINUTES,
    });
  }

  async verifyCodeForUser(
    userId: string,
    purpose: VerificationPurpose,
    code: string,
    targetIdNumber?: string,
  ): Promise<void> {
    const codeRow = await this.prisma.verificationCode.findFirst({
      where: {
        userId,
        purpose,
        verifiedAt: null,
        ...(targetIdNumber ? { targetIdNumber } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!codeRow) {
      throw new BadRequestException('Invalid verification code');
    }

    if (codeRow.attempts >= CODE_MAX_ATTEMPTS) {
      throw new BadRequestException('Verification code locked due to too many failed attempts');
    }

    const now = this.clock.now();
    if (codeRow.expiresAt <= now) {
      throw new BadRequestException('Verification code has expired');
    }

    const expectedBuf = Buffer.from(codeRow.codeHash, 'hex');
    const actualBuf = Buffer.from(this.hashToken(code), 'hex');
    const isMatch =
      expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!isMatch) {
      const updated = await this.prisma.verificationCode.update({
        where: { id: codeRow.id },
        data: { attempts: { increment: 1 } },
        select: { attempts: true },
      });

      if (updated.attempts >= CODE_MAX_ATTEMPTS) {
        throw new BadRequestException('Verification code locked due to too many failed attempts');
      }

      throw new BadRequestException('Invalid verification code');
    }

    await this.prisma.verificationCode.update({
      where: { id: codeRow.id },
      data: { verifiedAt: now },
    });
  }

  private async signAccessToken(userId: string, email: string, role: Role): Promise<string> {
    return this.jwtService.signAsync(
      { sub: userId, email, role },
      {
        secret: this.config.jwtAccessSecret,
        expiresIn: this.config.jwtAccessTtl as `${number}${'s' | 'm' | 'h' | 'd'}`,
      },
    );
  }

  private async createRefreshTokenFamily(userId: string, meta: RequestMeta): Promise<string> {
    const rawToken = this.generateOpaqueToken();
    const tokenHash = this.hashToken(rawToken);
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + this.config.jwtRefreshTtlDays * 24 * 60 * 60 * 1000);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId: crypto.randomUUID(),
        tokenHash,
        expiresAt,
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });

    return rawToken;
  }

  private generateOtp(): string {
    return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  private generateOpaqueToken(): string {
    return crypto.randomBytes(48).toString('base64url');
  }

  private hashToken(value: string): string {
    return crypto.createHmac('sha256', this.config.codeHmacSecret).update(value).digest('hex');
  }

  private accessExpiresInSeconds(): number {
    const ttl = this.config.jwtAccessTtl.trim();
    const match = /^(\d+)([smhd])$/i.exec(ttl);
    if (!match) return 900;
    const val = Number.parseInt(match[1], 10);
    const unit = match[2].toLowerCase();
    if (unit === 's') return val;
    if (unit === 'm') return val * 60;
    if (unit === 'h') return val * 3600;
    return val * 86400;
  }
}
