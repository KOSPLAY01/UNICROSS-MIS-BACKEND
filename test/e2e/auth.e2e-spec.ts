import request from 'supertest';
import { createTestApp, loginAndGetToken, TestAppContext } from './test-app.helper';

describe('Auth (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    await ctx.resetDb();
  });

  it('rejects weak passwords and missing consent on register', async () => {
    await request(ctx.server)
      .post('/api/v1/auth/register')
      .send({
        type: 'student',
        email: 'weak@unicross.edu.ng',
        phone: '+2348012345678',
        password: 'password123',
        consent: true,
      })
      .expect(400);

    await request(ctx.server)
      .post('/api/v1/auth/register')
      .send({
        type: 'student',
        email: 'noconsent@unicross.edu.ng',
        phone: '+2348012345678',
        password: 'StrongPass#2026',
        consent: false,
      })
      .expect(400);
  });

  it('handles full register, code errors, expiry, lockout, login, refresh rotation & reuse, logout', async () => {
    const email = 'student.flow@unicross.edu.ng';
    const password = 'StrongPass#2026';

    const regRes = await request(ctx.server)
      .post('/api/v1/auth/register')
      .send({
        type: 'student',
        email,
        phone: '+2348099887766',
        password,
        consent: true,
      })
      .expect(201);

    // Duplicate unverified registration returns identical generic shape
    const dupRes = await request(ctx.server)
      .post('/api/v1/auth/register')
      .send({
        type: 'student',
        email,
        phone: '+2348099887766',
        password,
        consent: true,
      })
      .expect(201);
    expect(dupRes.body).toEqual(regRes.body);

    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.studentId).toBeTruthy();

    // Unverified user cannot log in
    await request(ctx.server).post('/api/v1/auth/login').send({ email, password }).expect(401);

    const code1 = ctx.mail.getLatestCodeFor(email, 'EMAIL_VERIFY')!;
    expect(code1).toMatch(/^\d{6}$/);

    // Wrong code fails
    await request(ctx.server)
      .post('/api/v1/auth/verify-email')
      .send({ email, code: '000000' === code1 ? '000001' : '000000' })
      .expect(400);

    // Expired code fails (advance clock by 11 minutes)
    ctx.clock.advanceMinutes(11);
    await request(ctx.server)
      .post('/api/v1/auth/verify-email')
      .send({ email, code: code1 })
      .expect(400);

    // Request fresh code via duplicate registration while unverified
    await request(ctx.server)
      .post('/api/v1/auth/register')
      .send({
        type: 'student',
        email,
        phone: '+2348099887766',
        password,
        consent: true,
      })
      .expect(201);

    const code2 = ctx.mail.getLatestCodeFor(email, 'EMAIL_VERIFY')!;
    const wrongCode = code2 === '999999' ? '999998' : '999999';

    // 5 wrong attempts lock out the code
    for (let i = 0; i < 5; i++) {
      await request(ctx.server)
        .post('/api/v1/auth/verify-email')
        .send({ email, code: wrongCode })
        .expect(400);
    }

    // Even the real code2 is now locked
    await request(ctx.server)
      .post('/api/v1/auth/verify-email')
      .send({ email, code: code2 })
      .expect(400);

    // Re-issue a fresh code and verify
    await request(ctx.server)
      .post('/api/v1/auth/register')
      .send({
        type: 'student',
        email,
        phone: '+2348099887766',
        password,
        consent: true,
      })
      .expect(201);

    const code3 = ctx.mail.getLatestCodeFor(email, 'EMAIL_VERIFY')!;
    await request(ctx.server)
      .post('/api/v1/auth/verify-email')
      .send({ email, code: code3 })
      .expect(200);

    // Verified duplicate registration still returns exact same generic response
    const dupVerified = await request(ctx.server)
      .post('/api/v1/auth/register')
      .send({
        type: 'student',
        email,
        phone: '+2348099887766',
        password,
        consent: true,
      })
      .expect(201);
    expect(dupVerified.body).toEqual(regRes.body);

    // Login succeeds and sets httpOnly cookie
    const login = await loginAndGetToken(ctx.app, email, password);
    expect(login.accessToken).toBeTruthy();
    expect(login.cookies.some((c) => c.includes('refresh_token=') && c.includes('HttpOnly'))).toBe(
      true,
    );

    const meRes = await request(ctx.server)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${login.accessToken}`)
      .expect(200);
    expect(meRes.body).toMatchObject({
      email,
      role: 'STUDENT',
      recordType: 'STUDENT',
      recordId: user.studentId,
      recordStatus: 'DRAFT',
    });

    // Refresh rotation succeeds
    const refresh1 = await request(ctx.server)
      .post('/api/v1/auth/refresh')
      .set('Cookie', login.cookies)
      .expect(200);
    const body1 = refresh1.body as { accessToken: string };
    expect(body1.accessToken).toBeTruthy();
    const cookies1 = refresh1.headers['set-cookie'] as unknown as string[];

    // Reusing old refresh token detects reuse and revokes the entire chain
    await request(ctx.server).post('/api/v1/auth/refresh').set('Cookie', login.cookies).expect(401);

    // The previously rotated cookie1 is now ALSO revoked
    await request(ctx.server).post('/api/v1/auth/refresh').set('Cookie', cookies1).expect(401);

    // Login again and log out
    const login2 = await loginAndGetToken(ctx.app, email, password);
    await request(ctx.server)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${login2.accessToken}`)
      .set('Cookie', login2.cookies)
      .expect(200);

    await request(ctx.server)
      .post('/api/v1/auth/refresh')
      .set('Cookie', login2.cookies)
      .expect(401);
  });

  it('supports forgot-password, reset-password, change-password, and login lockout', async () => {
    const email = 'staff.flow@unicross.edu.ng';
    const initialPassword = 'StaffPass#2026';

    await request(ctx.server)
      .post('/api/v1/auth/register')
      .send({
        type: 'staff',
        email,
        phone: '+2348022233344',
        password: initialPassword,
        consent: true,
      })
      .expect(201);

    const verifyCode = ctx.mail.getLatestCodeFor(email, 'EMAIL_VERIFY')!;
    await request(ctx.server)
      .post('/api/v1/auth/verify-email')
      .send({ email, code: verifyCode })
      .expect(200);

    // Unknown and known emails return identical forgot-password response
    const forgotUnknown = await request(ctx.server)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'missing@unicross.edu.ng' })
      .expect(200);

    const forgotKnown = await request(ctx.server)
      .post('/api/v1/auth/forgot-password')
      .send({ email })
      .expect(200);
    expect(forgotKnown.body).toEqual(forgotUnknown.body);

    const resetCode = ctx.mail.getLatestCodeFor(email, 'PASSWORD_RESET')!;
    const resetPassword = 'ResetPass#2026';

    await request(ctx.server)
      .post('/api/v1/auth/reset-password')
      .send({ email, code: resetCode, newPassword: resetPassword })
      .expect(200);

    // Old password rejected, new password accepted
    await request(ctx.server)
      .post('/api/v1/auth/login')
      .send({ email, password: initialPassword })
      .expect(401);

    const loginAfterReset = await loginAndGetToken(ctx.app, email, resetPassword);

    // Change password
    const finalPassword = 'FinalPass#2026';
    await request(ctx.server)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${loginAfterReset.accessToken}`)
      .send({ currentPassword: 'WrongCurrent#1', newPassword: finalPassword })
      .expect(400);

    await request(ctx.server)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${loginAfterReset.accessToken}`)
      .send({ currentPassword: resetPassword, newPassword: finalPassword })
      .expect(200);

    // Account lockout after 5 repeated failed logins
    for (let i = 0; i < 4; i++) {
      await request(ctx.server)
        .post('/api/v1/auth/login')
        .send({ email, password: 'WrongPassword#99' })
        .expect(401);
    }

    // 5th failure triggers lockout (429)
    await request(ctx.server)
      .post('/api/v1/auth/login')
      .send({ email, password: 'WrongPassword#99' })
      .expect(429);

    // Even valid password fails while locked
    await request(ctx.server)
      .post('/api/v1/auth/login')
      .send({ email, password: finalPassword })
      .expect(429);

    // Advance clock past 15-minute lockout -> login succeeds
    ctx.clock.advanceMinutes(16);
    await loginAndGetToken(ctx.app, email, finalPassword);
  });
});
