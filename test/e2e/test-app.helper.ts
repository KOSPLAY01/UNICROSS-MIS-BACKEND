import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import * as dotenv from 'dotenv';
import * as path from 'path';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { ClockService } from '../../src/common/clock/clock.service';
import { AppConfigService } from '../../src/config/app-config.service';
import { EnvironmentVariables, validateEnv } from '../../src/config/env.validation';
import { ConsoleMailService } from '../../src/mail/console-mail.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { InMemoryStorageService } from '../../src/storage/in-memory-storage.service';
import { runSeed } from '../../prisma/seed';

export function loadTestEnv(): void {
  for (const key of [
    'DATABASE_URL_UNPOOLED',
    'NEON_BRANCH',
    'NEON_BRANCH_ID',
    'NEON_FUNCTION_HOST_SUFFIX',
    'AWS_ENDPOINT_URL_S3',
    'AWS_REGION',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
  ]) {
    delete process.env[key];
  }
  dotenv.config({ path: path.resolve(process.cwd(), '.env.test'), override: true });
  process.env.NODE_ENV = 'test';
  const dbUrl = process.env.DATABASE_URL ?? '';
  if (dbUrl.includes('neon.tech')) {
    throw new Error('Refusing to run tests against a Neon database URL');
  }
}

export class FakeClockService extends ClockService {
  private currentTime: Date;

  constructor(initialDate: Date = new Date('2026-11-30T10:00:00.000Z')) {
    super();
    this.currentTime = new Date(initialDate.getTime());
  }

  override now(): Date {
    return new Date(this.currentTime.getTime());
  }

  setNow(date: Date): void {
    this.currentTime = new Date(date.getTime());
  }

  advanceMs(ms: number): void {
    this.currentTime = new Date(this.currentTime.getTime() + ms);
  }

  advanceMinutes(minutes: number): void {
    this.advanceMs(minutes * 60 * 1000);
  }
}

export type SupertestServer = Parameters<typeof request>[0];

export interface TestAppContext {
  app: INestApplication;
  server: SupertestServer;
  moduleRef: TestingModule;
  prisma: PrismaService;
  mail: ConsoleMailService;
  storage: InMemoryStorageService;
  clock: FakeClockService;
  close: () => Promise<void>;
  resetDb: () => Promise<void>;
}

export async function createTestApp(options?: {
  envOverrides?: Record<string, string | undefined>;
}): Promise<TestAppContext> {
  loadTestEnv();

  const previousValues = new Map<string, string | undefined>();
  if (options?.envOverrides) {
    for (const [k, v] of Object.entries(options.envOverrides)) {
      previousValues.set(k, process.env[k]);
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }

  const fakeClock = new FakeClockService();
  const validatedEnv = validateEnv({ ...process.env });
  const testConfigService = new ConfigService<EnvironmentVariables, true>(validatedEnv);
  const testAppConfig = new AppConfigService(testConfigService);

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(ConfigService)
    .useValue(testConfigService)
    .overrideProvider(AppConfigService)
    .useValue(testAppConfig)
    .overrideProvider(ClockService)
    .useValue(fakeClock)
    .compile();

  const app = moduleRef.createNestApplication({ rawBody: true });
  configureApp(app, { enableLogger: false });
  await app.init();

  const prisma = app.get(PrismaService);
  const mail = app.get(ConsoleMailService);
  const storage = app.get(InMemoryStorageService);

  const resetDb = async (): Promise<void> => {
    mail.clearCaptured();
    storage.clear();
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "AuditLog",
        "ImportRow",
        "ImportJob",
        "IdCardPrint",
        "IdCardBatch",
        "IdCard",
        "LevelHistory",
        "ProgressionRun",
        "Job",
        "Guardian",
        "StaffQualification",
        "Student",
        "Staff",
        "RefreshToken",
        "VerificationCode",
        "User",
        "ProgrammeEntryRule",
        "Programme",
        "OrgUnit",
        "Campus",
        "RankAlias",
        "Rank",
        "StaffCategory",
        "AcademicSession",
        "Setting",
        "EntryMode",
        "CardCounter"
      RESTART IDENTITY CASCADE
    `);
    await runSeed(prisma);
  };

  await resetDb();

  const close = async (): Promise<void> => {
    await app.close();
    for (const [k, prev] of previousValues.entries()) {
      if (prev === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = prev;
      }
    }
  };

  return {
    app,
    server: app.getHttpServer() as SupertestServer,
    moduleRef,
    prisma,
    mail,
    storage,
    clock: fakeClock,
    close,
    resetDb,
  };
}

export async function loginAndGetToken(
  app: INestApplication,
  email: string,
  password: string,
): Promise<{ accessToken: string; cookies: string[] }> {
  const res = await request(app.getHttpServer() as SupertestServer)
    .post('/api/v1/auth/login')
    .send({ email, password })
    .expect(200);

  const body = res.body as { accessToken: string };
  const rawSetCookie = res.headers['set-cookie'];
  const cookies = Array.isArray(rawSetCookie)
    ? rawSetCookie
    : rawSetCookie
      ? [String(rawSetCookie)]
      : [];

  return { accessToken: body.accessToken, cookies };
}

export async function registerVerifyAndLogin(
  ctx: TestAppContext,
  input: {
    type: 'student' | 'staff';
    email: string;
    phone?: string;
    password?: string;
  },
): Promise<{ accessToken: string; cookies: string[]; userId: string }> {
  const password = input.password ?? 'ValidPass#2026';
  const phone = input.phone ?? '+2348011122233';

  await request(ctx.server)
    .post('/api/v1/auth/register')
    .send({
      type: input.type,
      email: input.email,
      phone,
      password,
      consent: true,
    })
    .expect(201);

  const code = ctx.mail.getLatestCodeFor(input.email, 'EMAIL_VERIFY');
  if (!code) {
    throw new Error(`No EMAIL_VERIFY code captured for ${input.email}`);
  }

  await request(ctx.server)
    .post('/api/v1/auth/verify-email')
    .send({ email: input.email, code })
    .expect(200);

  const loginRes = await loginAndGetToken(ctx.app, input.email, password);
  const meRes = await request(ctx.server)
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${loginRes.accessToken}`)
    .expect(200);

  const me = meRes.body as { id: string };
  return { ...loginRes, userId: me.id };
}
