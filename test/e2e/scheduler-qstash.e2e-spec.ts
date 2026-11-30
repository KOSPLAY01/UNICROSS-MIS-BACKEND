import * as crypto from 'crypto';
import request from 'supertest';
import { ProgressionSchedulerService } from '../../src/jobs/progression-scheduler.service';
import { createTestApp, TestAppContext } from './test-app.helper';

function signQstashPayload(input: { signingKey: string; url: string; body: string }): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const bodyHash = crypto.createHash('sha256').update(input.body).digest('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: 'Upstash',
      sub: input.url,
      exp: nowSec + 300,
      nbf: nowSec - 10,
      jti: crypto.randomUUID(),
      body: bodyHash,
    }),
  ).toString('base64url');

  const signature = crypto
    .createHmac('sha256', input.signingKey)
    .update(`${header}.${payload}`)
    .digest('base64url');

  return `${header}.${payload}.${signature}`;
}

describe('Scheduler & QStash Internal Endpoint (e2e)', () => {
  describe('without QStash signing keys configured', () => {
    let ctx: TestAppContext;
    let scheduler: ProgressionSchedulerService;

    beforeAll(async () => {
      ctx = await createTestApp({
        envOverrides: {
          QSTASH_CURRENT_SIGNING_KEY: undefined,
          QSTASH_NEXT_SIGNING_KEY: undefined,
        },
      });
      scheduler = ctx.app.get(ProgressionSchedulerService);
    });

    afterAll(async () => {
      await ctx.close();
    });

    beforeEach(async () => {
      await ctx.resetDb();
    });

    it('returns 503 when QStash signing keys are absent', async () => {
      await request(ctx.server)
        .post('/api/v1/internal/progression/nightly')
        .send({ source: 'qstash' })
        .expect(503);
    });

    it('executes scheduler stub at most once per academic session after startDate', async () => {
      // Session whose startDate is in the future does not run
      const futureSession = await ctx.prisma.academicSession.create({
        data: {
          label: '2027/2028',
          startYear: 2027,
          startDate: new Date('2027-10-01'),
          isCurrent: true,
        },
      });

      await scheduler.handleNightlyCron();
      await scheduler.handleHourlyCatchUp();
      expect(
        await ctx.prisma.progressionRun.count({ where: { sessionId: futureSession.id } }),
      ).toBe(0);

      // Update current session to a startDate that has arrived
      await ctx.prisma.academicSession.update({
        where: { id: futureSession.id },
        data: { isCurrent: false },
      });
      const dueSession = await ctx.prisma.academicSession.create({
        data: {
          label: '2026/2027',
          startYear: 2026,
          startDate: new Date('2026-10-01'),
          isCurrent: true,
        },
      });

      // Nightly cron + hourly catch-up firing concurrently -> exactly ONE ProgressionRun
      await Promise.all([
        scheduler.handleNightlyCron(),
        scheduler.handleHourlyCatchUp(),
        scheduler.triggerNightlyProgression(),
      ]);

      const runs = await ctx.prisma.progressionRun.findMany({
        where: { sessionId: dueSession.id },
      });
      expect(runs).toHaveLength(1);
    });
  });

  describe('with QStash signing keys configured', () => {
    const currentKey = 'sig_current_test_key_1234567890';
    const nextKey = 'sig_next_test_key_0987654321';
    const appBaseUrl = 'https://api.test.unicross.edu.ng';
    let ctx: TestAppContext;

    beforeAll(async () => {
      ctx = await createTestApp({
        envOverrides: {
          APP_BASE_URL: appBaseUrl,
          QSTASH_CURRENT_SIGNING_KEY: currentKey,
          QSTASH_NEXT_SIGNING_KEY: nextKey,
        },
      });
    });

    afterAll(async () => {
      await ctx.close();
    });

    beforeEach(async () => {
      await ctx.resetDb();
    });

    it('rejects missing or invalid QStash signatures with 401 and accepts valid signatures', async () => {
      const server = ctx.server;
      const rawBody = JSON.stringify({ source: 'qstash-nightly' });
      const targetUrl = `${appBaseUrl}/api/v1/internal/progression/nightly`;

      await request(server)
        .post('/api/v1/internal/progression/nightly')
        .set('Content-Type', 'application/json')
        .send(rawBody)
        .expect(401);

      await request(server)
        .post('/api/v1/internal/progression/nightly')
        .set('Content-Type', 'application/json')
        .set('Upstash-Signature', 'invalid.jwt.signature')
        .send(rawBody)
        .expect(401);

      const session = await ctx.prisma.academicSession.create({
        data: {
          label: '2026/2027',
          startYear: 2026,
          startDate: new Date('2026-10-01'),
          isCurrent: true,
        },
      });

      const sig = signQstashPayload({
        signingKey: currentKey,
        url: targetUrl,
        body: rawBody,
      });

      const okRes = await request(server)
        .post('/api/v1/internal/progression/nightly')
        .set('Content-Type', 'application/json')
        .set('Upstash-Signature', sig)
        .send(rawBody)
        .expect(200);

      expect(okRes.body).toMatchObject({
        ran: true,
        reason: 'executed_stub',
        sessionId: session.id,
      });

      // Second trigger on same session is idempotent
      const sig2 = signQstashPayload({
        signingKey: nextKey,
        url: targetUrl,
        body: rawBody,
      });
      const secondRes = await request(server)
        .post('/api/v1/internal/progression/nightly')
        .set('Content-Type', 'application/json')
        .set('Upstash-Signature', sig2)
        .send(rawBody)
        .expect(200);

      expect(secondRes.body).toMatchObject({
        ran: false,
        reason: 'already_ran',
        sessionId: session.id,
      });
    });
  });
});
