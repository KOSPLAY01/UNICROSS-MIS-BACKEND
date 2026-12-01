import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AuditInterceptor } from './audit/audit.interceptor';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { CommonModule } from './common/common.module';
import { RATE_LIMIT_BUCKET_KEY, RateLimitBucket } from './common/decorators/rate-limit.decorator';
import { AppThrottlerGuard } from './common/guards/app-throttler.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { buildPinoConfig } from './common/logger/logger.config';
import { AppConfigModule } from './config/app-config.module';
import { AppConfigService } from './config/app-config.service';
import { DashboardModule } from './dashboard/dashboard.module';
import { HealthModule } from './health/health.module';
import { IdCardsModule } from './id-cards/id-cards.module';
import { ImportsModule } from './imports/imports.module';
import { JobsModule } from './jobs/jobs.module';
import { ListsModule } from './lists/lists.module';
import { MailModule } from './mail/mail.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProgressionModule } from './progression/progression.module';
import { RecordsModule } from './records/records.module';
import { SettingsModule } from './settings/settings.module';
import { SignupModule } from './signup/signup.module';
import { StorageModule } from './storage/storage.module';
import { VerifyModule } from './verify/verify.module';

function matchesBucket(expected: RateLimitBucket) {
  return (context: { getHandler: () => object; getClass: () => object }): boolean => {
    const bucket =
      (Reflect.getMetadata(RATE_LIMIT_BUCKET_KEY, context.getHandler()) as
        RateLimitBucket | undefined) ??
      (Reflect.getMetadata(RATE_LIMIT_BUCKET_KEY, context.getClass()) as
        RateLimitBucket | undefined);
    return bucket !== expected;
  };
}

@Module({
  imports: [
    AppConfigModule,
    LoggerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => buildPinoConfig(config.logLevel, config.nodeEnv),
    }),
    ScheduleModule.forRoot(),
    EventEmitterModule.forRoot(),
    ThrottlerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [
          {
            name: 'login',
            limit: config.throttleLoginLimit,
            ttl: config.throttleLoginTtlMs,
            skipIf: matchesBucket('login'),
          },
          {
            name: 'sensitive',
            limit: config.throttleAuthSensitiveLimit,
            ttl: config.throttleAuthSensitiveTtlMs,
            skipIf: matchesBucket('sensitive'),
          },
          {
            name: 'idCheck',
            limit: config.throttleIdCheckLimit,
            ttl: config.throttleIdCheckTtlMs,
            skipIf: matchesBucket('idCheck'),
          },
          {
            name: 'verify',
            limit: config.throttleVerifyLimit,
            ttl: config.throttleVerifyTtlMs,
            skipIf: matchesBucket('verify'),
          },
        ],
      }),
    }),
    CommonModule,
    PrismaModule,
    StorageModule,
    MailModule,
    SettingsModule,
    DashboardModule,
    ProgressionModule,
    ImportsModule,
    IdCardsModule,
    JobsModule,
    AuthModule,
    ListsModule,
    AuditModule,
    HealthModule,
    SignupModule,
    RecordsModule,
    VerifyModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: AppThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
})
export class AppModule {}
