import request from 'supertest';
import { createTestApp, registerVerifyAndLogin, TestAppContext } from './test-app.helper';

describe('Roles Guard (e2e)', () => {
  let ctx: TestAppContext;
  let studentToken: string;
  let staffToken: string;

  const dummyId = '11111111-1111-4111-8111-111111111111';

  const protectedRoutes: Array<{ method: 'get' | 'post' | 'patch' | 'put'; path: string }> = [
    { method: 'post', path: '/api/v1/auth/logout' },
    { method: 'post', path: '/api/v1/auth/change-password' },
    { method: 'get', path: '/api/v1/auth/me' },
    { method: 'get', path: '/api/v1/lists/campuses' },
    { method: 'post', path: '/api/v1/lists/campuses' },
    { method: 'patch', path: `/api/v1/lists/campuses/${dummyId}` },
    { method: 'get', path: `/api/v1/programmes/${dummyId}/entry-rules` },
    { method: 'put', path: `/api/v1/programmes/${dummyId}/entry-rules/${dummyId}` },
    { method: 'post', path: `/api/v1/sessions/${dummyId}/set-current` },
    { method: 'get', path: `/api/v1/ranks/${dummyId}/aliases` },
    { method: 'post', path: `/api/v1/ranks/${dummyId}/aliases` },
    { method: 'get', path: '/api/v1/settings/progression' },
    { method: 'put', path: '/api/v1/settings/progression' },
    { method: 'get', path: '/api/v1/audit-logs' },
  ];

  const adminOnlyRoutes: Array<{ method: 'get' | 'post' | 'patch' | 'put'; path: string }> = [
    { method: 'post', path: '/api/v1/lists/campuses' },
    { method: 'patch', path: `/api/v1/lists/campuses/${dummyId}` },
    { method: 'put', path: `/api/v1/programmes/${dummyId}/entry-rules/${dummyId}` },
    { method: 'post', path: `/api/v1/sessions/${dummyId}/set-current` },
    { method: 'get', path: `/api/v1/ranks/${dummyId}/aliases` },
    { method: 'post', path: `/api/v1/ranks/${dummyId}/aliases` },
    { method: 'get', path: '/api/v1/settings/progression' },
    { method: 'put', path: '/api/v1/settings/progression' },
    { method: 'get', path: '/api/v1/audit-logs' },
  ];

  beforeAll(async () => {
    ctx = await createTestApp();
    const student = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'role.student@unicross.edu.ng',
    });
    const staff = await registerVerifyAndLogin(ctx, {
      type: 'staff',
      email: 'role.staff@unicross.edu.ng',
    });
    studentToken = student.accessToken;
    staffToken = staff.accessToken;
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('returns 401 without a token on every non-public route', async () => {
    const server = ctx.server;
    for (const route of protectedRoutes) {
      await request(server)[route.method](route.path).expect(401);
    }
  });

  it('returns 403 for STUDENT and STAFF on every Admin route', async () => {
    const server = ctx.server;
    for (const route of adminOnlyRoutes) {
      await request(server)
        [route.method](route.path)
        .set('Authorization', `Bearer ${studentToken}`)
        .expect(403);

      await request(server)
        [route.method](route.path)
        .set('Authorization', `Bearer ${staffToken}`)
        .expect(403);
    }
  });
});
