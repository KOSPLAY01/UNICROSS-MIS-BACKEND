import request from 'supertest';
import {
  createTestApp,
  loginAndGetToken,
  registerVerifyAndLogin,
  TestAppContext,
} from './test-app.helper';

describe('Lists & Settings (e2e)', () => {
  let ctx: TestAppContext;
  let adminToken: string;
  let studentToken: string;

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
    const student = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'list.reader@unicross.edu.ng',
    });
    studentToken = student.accessToken;
  });

  it('creates, edits, filters, validates parents, and soft-retires reference lists', async () => {
    const server = ctx.server;

    const campusRes = await request(server)
      .post('/api/v1/lists/campuses')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Calabar Campus', code: 'CAL' })
      .expect(201);
    const campusId = (campusRes.body as { id: string }).id;

    const facultyRes = await request(server)
      .post('/api/v1/lists/faculties')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Faculty of Computing', code: 'FOC', campusId })
      .expect(201);
    const facultyId = (facultyRes.body as { id: string }).id;

    // Department without parentId fails
    await request(server)
      .post('/api/v1/lists/departments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Computer Science' })
      .expect(400);

    // Department pointing to non-faculty fails
    await request(server)
      .post('/api/v1/lists/departments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Computer Science', parentId: campusId })
      .expect(400);

    const deptRes = await request(server)
      .post('/api/v1/lists/departments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Computer Science', code: 'CSC', parentId: facultyId, campusId })
      .expect(201);
    const deptId = (deptRes.body as { id: string }).id;

    // Programme pointing to faculty instead of department fails
    await request(server)
      .post('/api/v1/lists/programmes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'B.Sc. Computer Science', departmentId: facultyId })
      .expect(400);

    const progRes = await request(server)
      .post('/api/v1/lists/programmes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'B.Sc. Computer Science', code: 'BSC-CSC', departmentId: deptId })
      .expect(201);
    const progId = (progRes.body as { id: string }).id;

    // Retire programme
    await request(server)
      .patch(`/api/v1/lists/programmes/${progId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(200);

    // Excluded by default for logged-in student
    const defaultList = await request(server)
      .get('/api/v1/lists/programmes')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect((defaultList.body as { data: unknown[] }).data).toHaveLength(0);

    // Included when includeRetired=true
    const withRetired = await request(server)
      .get('/api/v1/lists/programmes?includeRetired=true')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((withRetired.body as { data: Array<{ id: string; isActive: boolean }> }).data).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: progId, isActive: false })]),
    );

    // Retire faculty -> cannot create new department under retired faculty
    await request(server)
      .patch(`/api/v1/lists/faculties/${facultyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })
      .expect(200);

    await request(server)
      .post('/api/v1/lists/departments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Software Engineering', parentId: facultyId })
      .expect(400);
  });

  it('validates programme entry rules and rank aliases uniqueness', async () => {
    const server = ctx.server;

    const faculty = await request(server)
      .post('/api/v1/lists/faculties')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Physical Sciences' })
      .expect(201);
    const dept = await request(server)
      .post('/api/v1/lists/departments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Mathematics', parentId: (faculty.body as { id: string }).id })
      .expect(201);
    const prog = await request(server)
      .post('/api/v1/lists/programmes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'B.Sc. Mathematics', departmentId: (dept.body as { id: string }).id })
      .expect(201);

    const modes = await request(server)
      .get('/api/v1/lists/entry-modes')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    const utme = (modes.body as { data: Array<{ id: string; code: string }> }).data.find(
      (m) => m.code === 'UTME',
    )!;
    const progId = (prog.body as { id: string }).id;

    // Invalid startLevel (not multiple of 100) and durationYears (< 1)
    await request(server)
      .put(`/api/v1/programmes/${progId}/entry-rules/${utme.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ startLevel: 150, durationYears: 4 })
      .expect(400);

    await request(server)
      .put(`/api/v1/programmes/${progId}/entry-rules/${utme.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ startLevel: 100, durationYears: 0 })
      .expect(400);

    const validRule = await request(server)
      .put(`/api/v1/programmes/${progId}/entry-rules/${utme.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ startLevel: 100, durationYears: 4 })
      .expect(200);
    expect(validRule.body).toMatchObject({
      startLevel: 100,
      durationYears: 4,
      finalLevel: 400,
    });

    // Rank & alias uniqueness
    const rank = await request(server)
      .post('/api/v1/lists/ranks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'SENIOR LECTURER',
        track: 'ACADEMIC',
        salaryStructure: 'CONUASS',
        gradeLevel: '05',
      })
      .expect(201);
    const rankId = (rank.body as { id: string }).id;

    await request(server)
      .post(`/api/v1/ranks/${rankId}/aliases`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ alias: '  SNR LECTURER  ' })
      .expect(201);

    // Case-insensitive + trimmed duplicate fails with 409
    await request(server)
      .post(`/api/v1/ranks/${rankId}/aliases`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ alias: 'snr lecturer' })
      .expect(409);

    const aliasesRes = await request(server)
      .get(`/api/v1/ranks/${rankId}/aliases`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(aliasesRes.body).toHaveLength(1);
  });

  it('maintains exactly one current session even under simultaneous set-current calls', async () => {
    const server = ctx.server;

    const s1 = await request(server)
      .post('/api/v1/lists/sessions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ label: '2025/2026', startYear: 2025, startDate: '2025-10-01' })
      .expect(201);
    const s2 = await request(server)
      .post('/api/v1/lists/sessions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ label: '2026/2027', startYear: 2026, startDate: '2026-10-01' })
      .expect(201);

    const id1 = (s1.body as { id: string }).id;
    const id2 = (s2.body as { id: string }).id;

    const [r1, r2] = await Promise.all([
      request(server)
        .post(`/api/v1/sessions/${id1}/set-current`)
        .set('Authorization', `Bearer ${adminToken}`),
      request(server)
        .post(`/api/v1/sessions/${id2}/set-current`)
        .set('Authorization', `Bearer ${adminToken}`),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    const currentSessions = await ctx.prisma.academicSession.findMany({
      where: { isCurrent: true },
    });
    expect(currentSessions).toHaveLength(1);
  });

  it('reads and validates progression settings', async () => {
    const server = ctx.server;

    const current = await request(server)
      .get('/api/v1/settings/progression')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(current.body).toEqual({ maxExtraYears: 2, undoWindowDays: 7 });

    await request(server)
      .put('/api/v1/settings/progression')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ maxExtraYears: -1, undoWindowDays: 7 })
      .expect(400);

    await request(server)
      .put('/api/v1/settings/progression')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ maxExtraYears: 3, undoWindowDays: 10 })
      .expect(200);

    const updated = await request(server)
      .get('/api/v1/settings/progression')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(updated.body).toEqual({ maxExtraYears: 3, undoWindowDays: 10 });
  });
});
