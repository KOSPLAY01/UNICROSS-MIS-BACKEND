import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createTestApp, loginAndGetToken, TestAppContext } from './test-app.helper';

describe('Security Controls & Hardening (e2e)', () => {
  describe('headers, CORS, body size limits, mass assignment & PII log safety', () => {
    let ctx: TestAppContext;

    beforeAll(async () => {
      ctx = await createTestApp({
        envOverrides: {
          NODE_ENV: 'production',
          COOKIE_SECURE: 'true',
          COOKIE_SAME_SITE: 'lax',
          CORS_ORIGINS: 'https://portal.unicross.edu.ng',
          SWAGGER_ENABLED: 'true',
          SWAGGER_PUBLIC: 'false',
          SWAGGER_USER: 'sec-docs',
          SWAGGER_PASSWORD: 'sec-docs-password-123',
          QSTASH_CURRENT_SIGNING_KEY: 'sig_current_test_key',
          QSTASH_NEXT_SIGNING_KEY: 'sig_next_test_key',
        },
      });
    });

    afterAll(async () => {
      await ctx.close();
    });

    beforeEach(async () => {
      await ctx.resetDb();
    });

    it('emits Helmet security headers, enforces CORS allowlist, and protects Swagger in production', async () => {
      const res = await request(ctx.server)
        .get('/api/v1/health')
        .set('Origin', 'https://portal.unicross.edu.ng')
        .expect(200);

      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(res.headers['content-security-policy']).toContain("default-src 'self'");
      expect(res.headers['access-control-allow-origin']).toBe('https://portal.unicross.edu.ng');
      expect(res.headers['access-control-allow-credentials']).toBe('true');

      // Disallowed CORS origin does not receive ACAO header
      const badOriginRes = await request(ctx.server)
        .get('/api/v1/health')
        .set('Origin', 'https://evil.example.com')
        .expect(200);
      expect(badOriginRes.headers['access-control-allow-origin']).toBeUndefined();

      // Swagger requires Basic Auth in production
      await request(ctx.server).get('/api/docs').expect(401);
      await request(ctx.server).get('/api/docs-json').expect(401);
      const basicToken = Buffer.from('sec-docs:sec-docs-password-123').toString('base64');
      await request(ctx.server)
        .get('/api/docs-json')
        .set('Authorization', `Basic ${basicToken}`)
        .expect(200);
    });

    it('sets HttpOnly + Secure + SameSite cookie flags and detects refresh token reuse', async () => {
      // Production ConsoleMailService never logs or captures plaintext verification OTPs
      await request(ctx.server)
        .post('/api/v1/auth/register')
        .send({
          type: 'student',
          email: 'sec.cookie@unicross.edu.ng',
          phone: '+2348011122233',
          password: 'ValidPass#2026',
          consent: true,
        })
        .expect(201);
      expect(
        ctx.mail.getLatestCodeFor('sec.cookie@unicross.edu.ng', 'EMAIL_VERIFY'),
      ).toBeUndefined();

      const adminLogin = await loginAndGetToken(
        ctx.app,
        process.env.SEED_ADMIN_EMAIL!,
        process.env.SEED_ADMIN_PASSWORD!,
      );

      const cookieStr = adminLogin.cookies.join('; ');
      expect(cookieStr).toContain('refresh_token=');
      expect(cookieStr).toContain('HttpOnly');
      expect(cookieStr).toContain('Secure');
      expect(cookieStr.toLowerCase()).toContain('samesite=lax');

      // First refresh succeeds and rotates cookie
      const firstRefresh = await request(ctx.server)
        .post('/api/v1/auth/refresh')
        .set('Cookie', adminLogin.cookies)
        .expect(200);
      const rotatedCookies = firstRefresh.headers['set-cookie'] as unknown as string[];
      expect(
        Array.isArray(rotatedCookies) ? rotatedCookies.join(';') : String(rotatedCookies),
      ).toContain('refresh_token=');

      // Replaying the old (already rotated) refresh token fails 401 and revokes entire family
      await request(ctx.server)
        .post('/api/v1/auth/refresh')
        .set('Cookie', adminLogin.cookies)
        .expect(401);
      await request(ctx.server)
        .post('/api/v1/auth/refresh')
        .set('Cookie', rotatedCookies)
        .expect(401);
    });

    it('rejects mass assignment, oversized JSON payloads (413), malformed JSON (400), and invalid QStash signatures', async () => {
      // Mass assignment blocked by ValidationPipe (forbidNonWhitelisted)
      await request(ctx.server)
        .post('/api/v1/auth/register')
        .send({
          type: 'student',
          email: 'mass.assign@unicross.edu.ng',
          phone: '+2348011112222',
          password: 'ValidPassword#123',
          consent: true,
          role: 'ADMIN',
        })
        .expect(400);

      // Request body > 100 KB returns 413 in standard error shape without leaking stack traces
      const oversizedPayload = {
        email: 'oversized@unicross.edu.ng',
        password: 'a'.repeat(120 * 1024),
      };
      const tooLargeRes = await request(ctx.server)
        .post('/api/v1/auth/login')
        .send(oversizedPayload)
        .expect(413);
      expect(tooLargeRes.body).toEqual({
        statusCode: 413,
        error: 'PAYLOAD_TOO_LARGE',
        message: 'request entity too large',
        details: null,
      });

      // Malformed JSON returns 400 cleanly
      await request(ctx.server)
        .post('/api/v1/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"broken":')
        .expect(400);

      // Internal QStash endpoint rejects missing or forged signature
      await request(ctx.server).post('/api/v1/internal/progression/nightly').expect(401);
      await request(ctx.server)
        .post('/api/v1/internal/progression/nightly')
        .set('upstash-signature', 'invalid.jwt.token')
        .expect(401);
    });

    it('hides internal error stacks in production mode', async () => {
      const admin = await loginAndGetToken(
        ctx.app,
        process.env.SEED_ADMIN_EMAIL!,
        process.env.SEED_ADMIN_PASSWORD!,
      );
      const spy = jest
        .spyOn(ctx.app.get(PrismaService).student, 'groupBy')
        .mockRejectedValueOnce(new Error('sensitive postgres connection string leak'));

      try {
        const res = await request(ctx.server)
          .get('/api/v1/dashboard/summary')
          .set('Authorization', `Bearer ${admin.accessToken}`)
          .expect(500);

        expect(res.body).toEqual({
          statusCode: 500,
          error: 'Internal Server Error',
          message: 'Internal server error',
          details: null,
        });
        expect(JSON.stringify(res.body)).not.toContain('sensitive postgres');
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('rate limiting across every public route', () => {
    let rateCtx: TestAppContext;

    beforeAll(async () => {
      rateCtx = await createTestApp({
        envOverrides: {
          THROTTLE_LOGIN_LIMIT: '2',
          THROTTLE_LOGIN_TTL_MS: '60000',
          THROTTLE_AUTH_SENSITIVE_LIMIT: '2',
          THROTTLE_AUTH_SENSITIVE_TTL_MS: '60000',
          THROTTLE_ID_CHECK_LIMIT: '2',
          THROTTLE_ID_CHECK_TTL_MS: '60000',
          THROTTLE_VERIFY_LIMIT: '2',
          THROTTLE_VERIFY_TTL_MS: '60000',
        },
      });
    });

    afterAll(async () => {
      await rateCtx.close();
    });

    it('throttles auth, signup, verify, and readiness routes while keeping /health exempt', async () => {
      // /api/v1/health stays unthrottled for Render & QStash keep-awake probes
      for (let i = 0; i < 6; i += 1) {
        await request(rateCtx.server).get('/api/v1/health').expect(200);
      }

      // Login & Refresh share 'login' bucket (limit=2)
      await request(rateCtx.server).post('/api/v1/auth/refresh').expect(401);
      await request(rateCtx.server).post('/api/v1/auth/refresh').expect(401);
      await request(rateCtx.server).post('/api/v1/auth/refresh').expect(429);

      // Auth sensitive routes share 'sensitive' bucket (limit=2)
      await request(rateCtx.server)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'a@unicross.edu.ng' })
        .expect(200);
      await request(rateCtx.server)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'b@unicross.edu.ng' })
        .expect(200);
      await request(rateCtx.server)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'c@unicross.edu.ng' })
        .expect(429);

      // /signup/check-id uses 'idCheck' bucket (limit=2)
      await request(rateCtx.server)
        .get('/api/v1/signup/check-id?type=matricNumber&value=RATE-1')
        .expect(200);
      await request(rateCtx.server)
        .get('/api/v1/signup/check-id?type=matricNumber&value=RATE-2')
        .expect(200);
      await request(rateCtx.server)
        .get('/api/v1/signup/check-id?type=matricNumber&value=RATE-3')
        .expect(429);

      // /verify/:token & /health/ready use 'verify' bucket (limit=2 per route)
      await request(rateCtx.server).get('/api/v1/verify/tok-1').expect(200);
      await request(rateCtx.server).get('/api/v1/verify/tok-2').expect(200);
      await request(rateCtx.server).get('/api/v1/verify/tok-3').expect(429);

      await request(rateCtx.server).get('/api/v1/health/ready').expect(200);
      await request(rateCtx.server).get('/api/v1/health/ready').expect(200);
      await request(rateCtx.server).get('/api/v1/health/ready').expect(429);
    });
  });
});
