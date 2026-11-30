import request from 'supertest';
import { createTestApp, loginAndGetToken, TestAppContext } from './test-app.helper';

describe('Audit Logs (e2e)', () => {
  let ctx: TestAppContext;
  let adminToken: string;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    await ctx.resetDb();
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );
    adminToken = admin.accessToken;
  });

  it('records before and after snapshots without leaking secrets and supports all filters', async () => {
    const server = ctx.server;

    // Auth mutation should never store passwords or OTPs
    await request(server)
      .post('/api/v1/auth/register')
      .send({
        type: 'student',
        email: 'audit.student@unicross.edu.ng',
        phone: '+2348012340000',
        password: 'SuperSecretPassword#1',
        consent: true,
      })
      .expect(201);

    // Campus create + update
    const createRes = await request(server)
      .post('/api/v1/lists/campuses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Obubra Campus', code: 'OBU' })
      .expect(201);
    const campusId = (createRes.body as { id: string }).id;

    await request(server)
      .patch(`/api/v1/lists/campuses/${campusId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Obubra Main Campus', isActive: false })
      .expect(200);

    // Filter by entity + entityId
    const campusLogsRes = await request(server)
      .get(`/api/v1/audit-logs?entity=Campus&entityId=${campusId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const campusLogs = (
      campusLogsRes.body as {
        data: Array<{
          action: string;
          before: Record<string, unknown> | null;
          after: Record<string, unknown> | null;
          entity: string;
          entityId: string;
        }>;
        meta: { total: number };
      }
    ).data;

    expect(campusLogs).toHaveLength(2);
    const patchLog = campusLogs.find((l) => l.action.startsWith('PATCH'));
    const postLog = campusLogs.find((l) => l.action.startsWith('POST'));

    expect(postLog?.before).toBeNull();
    expect(postLog?.after).toMatchObject({ name: 'Obubra Campus', code: 'OBU' });

    expect(patchLog?.before).toMatchObject({ name: 'Obubra Campus', isActive: true });
    expect(patchLog?.after).toMatchObject({ name: 'Obubra Main Campus', isActive: false });

    // Verify no secret strings exist anywhere in AuditLog
    const allLogs = await ctx.prisma.auditLog.findMany();
    const serialized = JSON.stringify(allLogs);
    expect(serialized).not.toContain('SuperSecretPassword#1');
    expect(serialized).not.toContain(process.env.SEED_ADMIN_PASSWORD!);

    // Filter by userId, action, and date range
    const adminUser = await ctx.prisma.user.findUniqueOrThrow({
      where: { email: process.env.SEED_ADMIN_EMAIL!.toLowerCase() },
    });

    const filteredRes = await request(server)
      .get(
        `/api/v1/audit-logs?userId=${adminUser.id}&action=PATCH&from=2026-01-01&to=2026-12-31&page=1&limit=10`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const filteredBody = filteredRes.body as {
      data: Array<{ userId: string; action: string }>;
      meta: { total: number; page: number; limit: number };
    };
    expect(filteredBody.meta.total).toBeGreaterThanOrEqual(1);
    expect(filteredBody.data.every((row) => row.userId === adminUser.id)).toBe(true);
    expect(filteredBody.data.every((row) => row.action.includes('PATCH'))).toBe(true);
  });
});
