import sharp from 'sharp';
import request from 'supertest';
import {
  CardStatus,
  HolderType,
  MaritalStatus,
  OrgUnitType,
  RankTrack,
  RecordStatus,
  Sex,
  StaffType,
} from '../../src/generated/prisma/client';
import {
  createTestApp,
  loginAndGetToken,
  registerVerifyAndLogin,
  TestAppContext,
} from './test-app.helper';

describe('Dashboard Summary, Audit Filters & Record History (e2e)', () => {
  let ctx: TestAppContext;
  let jpegBuf: Buffer;

  beforeAll(async () => {
    jpegBuf = await sharp({
      create: { width: 640, height: 800, channels: 3, background: { r: 30, g: 80, b: 140 } },
    })
      .jpeg()
      .toBuffer();
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    ctx.clock.setNow(new Date('2026-12-01T10:00:00.000Z'));
    await ctx.resetDb();
  });

  it('computes exact grouped dashboard counts matching seeded data and enforces ADMIN only', async () => {
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );
    const stuUser = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'dash.student@unicross.edu.ng',
    });
    const stfUser = await registerVerifyAndLogin(ctx, {
      type: 'staff',
      email: 'dash.staff@unicross.edu.ng',
    });

    // Reject unauthenticated, student, and staff callers
    await request(ctx.server).get('/api/v1/dashboard/summary').expect(401);
    await request(ctx.server)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${stuUser.accessToken}`)
      .expect(403);
    await request(ctx.server)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${stfUser.accessToken}`)
      .expect(403);

    // Seed catalog + multiple campuses, faculties, levels, statuses, cards
    const calabar = await ctx.prisma.campus.create({ data: { name: 'Calabar Campus' } });
    const obubra = await ctx.prisma.campus.create({ data: { name: 'Obubra Campus' } });
    const facSci = await ctx.prisma.orgUnit.create({
      data: { name: 'Physical Sciences', type: OrgUnitType.FACULTY, campusId: calabar.id },
    });
    const facAgr = await ctx.prisma.orgUnit.create({
      data: { name: 'Agriculture', type: OrgUnitType.FACULTY, campusId: obubra.id },
    });
    const deptCsc = await ctx.prisma.orgUnit.create({
      data: {
        name: 'Computer Science',
        type: OrgUnitType.DEPARTMENT,
        parentId: facSci.id,
        campusId: calabar.id,
      },
    });
    const deptAgr = await ctx.prisma.orgUnit.create({
      data: {
        name: 'Agronomy',
        type: OrgUnitType.DEPARTMENT,
        parentId: facAgr.id,
        campusId: obubra.id,
      },
    });
    const progCsc = await ctx.prisma.programme.create({
      data: { name: 'B.Sc. Computer Science', departmentId: deptCsc.id },
    });
    const progAgr = await ctx.prisma.programme.create({
      data: { name: 'B.Agric Agronomy', departmentId: deptAgr.id },
    });
    const utme = await ctx.prisma.entryMode.findUniqueOrThrow({ where: { code: 'UTME' } });
    const session = await ctx.prisma.academicSession.create({
      data: {
        label: '2026/2027',
        startYear: 2026,
        startDate: new Date('2026-10-01'),
        isCurrent: true,
      },
    });
    const cat = await ctx.prisma.staffCategory.findUniqueOrThrow({ where: { code: 'PERMANENT' } });
    const rank = await ctx.prisma.rank.create({
      data: {
        name: 'Lecturer I',
        track: RankTrack.ACADEMIC,
        salaryStructure: 'CONUASS',
        gradeLevel: '4',
      },
    });

    // Update the existing DRAFT student (stuUser) + create 3 more students
    const stuDraftRow = await ctx.prisma.user.findUniqueOrThrow({ where: { id: stuUser.userId } });
    await ctx.prisma.student.update({
      where: { id: stuDraftRow.studentId! },
      data: {
        campus: { connect: { id: calabar.id } },
        programme: { connect: { id: progCsc.id } },
        entryMode: { connect: { id: utme.id } },
        entrySession: { connect: { id: session.id } },
        level: 100,
      },
    });

    const stPending = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/DASH/001',
        firstName: 'Pending',
        lastName: 'Student',
        campusId: calabar.id,
        programmeId: progCsc.id,
        entryModeId: utme.id,
        entrySessionId: session.id,
        level: 200,
        extraYears: 1,
        status: RecordStatus.PENDING,
      },
    });
    const stApproved = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/DASH/002',
        firstName: 'Approved',
        lastName: 'Extra',
        campusId: obubra.id,
        programmeId: progAgr.id,
        entryModeId: utme.id,
        entrySessionId: session.id,
        level: 400,
        extraYears: 3, // exceeds default maxExtraYears=2
        status: RecordStatus.APPROVED,
      },
    });
    await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/DASH/003',
        firstName: 'Inactive',
        lastName: 'Student',
        campusId: obubra.id,
        programmeId: progAgr.id,
        entryModeId: utme.id,
        entrySessionId: session.id,
        level: 400,
        extraYears: 0,
        status: RecordStatus.INACTIVE,
      },
    });

    // Update stfUser + create additional staff members
    const stfRow = await ctx.prisma.user.findUniqueOrThrow({ where: { id: stfUser.userId } });
    await ctx.prisma.staff.update({
      where: { id: stfRow.staffId! },
      data: {
        campus: { connect: { id: calabar.id } },
        orgUnit: { connect: { id: deptCsc.id } },
        category: { connect: { id: cat.id } },
        rank: { connect: { id: rank.id } },
        staffType: StaffType.ACADEMIC,
        status: RecordStatus.PENDING,
      },
    });
    const stfApproved = await ctx.prisma.staff.create({
      data: {
        computerNumber: 'CT/DASH/002',
        firstName: 'Grace',
        surname: 'Odey',
        campusId: obubra.id,
        orgUnitId: deptAgr.id,
        categoryId: cat.id,
        rankId: rank.id,
        staffType: StaffType.NON_TEACHING,
        status: RecordStatus.APPROVED,
      },
    });

    // Cards across statuses
    await ctx.prisma.idCard.createMany({
      data: [
        {
          holderType: HolderType.STUDENT,
          studentId: stApproved.id,
          cardNumber: 'UCS-000001',
          token: 'dashTok1_123456789012',
          status: CardStatus.ACTIVE,
          expiryYear: 2028,
        },
        {
          holderType: HolderType.STUDENT,
          studentId: stPending.id,
          cardNumber: 'UCS-000002',
          token: 'dashTok2_123456789012',
          status: CardStatus.REVOKED,
          expiryYear: 2027,
        },
        {
          holderType: HolderType.STAFF,
          staffId: stfApproved.id,
          cardNumber: 'UCT-000001',
          token: 'dashTok3_123456789012',
          status: CardStatus.REPLACED,
          expiryYear: null,
        },
      ],
    });

    const summaryRes = await request(ctx.server)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    const body = summaryRes.body as {
      pendingApprovalsTotal: number;
      maxExtraYears: number;
      students: {
        total: number;
        byStatus: Record<string, number>;
        pendingApprovals: number;
        extraYearsCount: number;
        exceedsMaxCount: number;
        byCampus: Array<{ campusName: string; count: number }>;
        byFaculty: Array<{ facultyName: string; count: number }>;
        byLevel: Array<{ level: number; count: number }>;
      };
      staff: {
        total: number;
        byStatus: Record<string, number>;
        pendingApprovals: number;
        byType: Record<string, number>;
        byCampus: Array<{ campusName: string; count: number }>;
      };
      cards: {
        total: number;
        byStatus: Record<string, number>;
      };
    };

    expect(body.maxExtraYears).toBe(2);
    expect(body.pendingApprovalsTotal).toBe(2); // 1 student + 1 staff

    expect(body.students.total).toBe(4);
    expect(body.students.byStatus).toEqual({
      DRAFT: 1,
      PENDING: 1,
      APPROVED: 1,
      RETURNED: 0,
      INACTIVE: 1,
    });
    expect(body.students.pendingApprovals).toBe(1);
    expect(body.students.extraYearsCount).toBe(2); // stPending(1), stApproved(3)
    expect(body.students.exceedsMaxCount).toBe(1); // stApproved(3 > 2)
    expect(body.students.byCampus).toEqual([
      { campusId: calabar.id, campusName: 'Calabar Campus', count: 2 },
      { campusId: obubra.id, campusName: 'Obubra Campus', count: 2 },
    ]);
    expect(body.students.byFaculty).toEqual([
      { facultyId: facAgr.id, facultyName: 'Agriculture', count: 2 },
      { facultyId: facSci.id, facultyName: 'Physical Sciences', count: 2 },
    ]);
    expect(body.students.byLevel).toEqual([
      { level: 100, count: 1 },
      { level: 200, count: 1 },
      { level: 400, count: 2 },
    ]);

    expect(body.staff.total).toBe(2);
    expect(body.staff.byStatus).toEqual({
      DRAFT: 0,
      PENDING: 1,
      APPROVED: 1,
      RETURNED: 0,
      INACTIVE: 0,
    });
    expect(body.staff.byType).toEqual({
      ACADEMIC: 1,
      LIBRARY: 0,
      NON_TEACHING: 1,
    });
    expect(body.staff.byCampus).toEqual([
      { campusId: calabar.id, campusName: 'Calabar Campus', count: 1 },
      { campusId: obubra.id, campusName: 'Obubra Campus', count: 1 },
    ]);

    expect(body.cards.total).toBe(3);
    expect(body.cards.byStatus).toEqual({
      ACTIVE: 1,
      REVOKED: 1,
      EXPIRED: 0,
      REPLACED: 1,
    });
  });

  it('returns chronological record history across lifecycle states and supports extra audit filters', async () => {
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );
    const stuUser = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'history.stu@unicross.edu.ng',
    });

    const campus = await ctx.prisma.campus.create({ data: { name: 'Calabar Campus' } });
    const fac = await ctx.prisma.orgUnit.create({
      data: { name: 'Physical Sciences', type: OrgUnitType.FACULTY, campusId: campus.id },
    });
    const dept = await ctx.prisma.orgUnit.create({
      data: {
        name: 'Computer Science',
        type: OrgUnitType.DEPARTMENT,
        parentId: fac.id,
        campusId: campus.id,
      },
    });
    const prog = await ctx.prisma.programme.create({
      data: { name: 'B.Sc. Computer Science', departmentId: dept.id },
    });
    const utme = await ctx.prisma.entryMode.findUniqueOrThrow({ where: { code: 'UTME' } });
    await ctx.prisma.programmeEntryRule.create({
      data: { programmeId: prog.id, entryModeId: utme.id, startLevel: 100, durationYears: 4 },
    });
    const session = await ctx.prisma.academicSession.create({
      data: {
        label: '2026/2027',
        startYear: 2026,
        startDate: new Date('2026-10-01'),
        isCurrent: true,
      },
    });
    const state = await ctx.prisma.state.findFirstOrThrow({ include: { lgas: true } });
    const lga = state.lgas[0];

    const stuRow = await ctx.prisma.user.findUniqueOrThrow({ where: { id: stuUser.userId } });
    const studentId = stuRow.studentId!;

    // 1. Draft save
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${stuUser.accessToken}`)
      .send({
        matricNumber: 'UNI/HIST/2026/001',
        firstName: 'Kemi',
        lastName: 'Adeyemi',
        phone: '+2348035556666',
        address: '10 University Road',
        sex: Sex.FEMALE,
        maritalStatus: MaritalStatus.SINGLE,
        bloodGroup: 'O+',
        campusId: campus.id,
        facultyId: fac.id,
        departmentId: dept.id,
        programmeId: prog.id,
        entryModeId: utme.id,
        entrySessionId: session.id,
        stateId: state.id,
        lgaId: lga.id,
        guardians: [
          {
            name: 'Mr Adeyemi',
            phone: '+2348031110000',
            address: '10 University Road',
            relationship: 'FATHER',
          },
        ],
      })
      .expect(200);

    // Upload photo cleanly
    const upRes = await request(ctx.server)
      .post('/api/v1/me/photo/upload-url')
      .set('Authorization', `Bearer ${stuUser.accessToken}`)
      .send({ contentType: 'image/jpeg', sizeBytes: jpegBuf.length })
      .expect(200);
    const { key } = upRes.body as { key: string };
    await ctx.storage.putObject(key, jpegBuf, 'image/jpeg');
    await request(ctx.server)
      .post('/api/v1/me/photo/confirm')
      .set('Authorization', `Bearer ${stuUser.accessToken}`)
      .send({ key })
      .expect(200);

    // 2. Submit -> PENDING
    await request(ctx.server)
      .post('/api/v1/me/profile/submit')
      .set('Authorization', `Bearer ${stuUser.accessToken}`)
      .expect(200);

    // 3. Admin return -> RETURNED
    await request(ctx.server)
      .post(`/api/v1/students/${studentId}/return`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ reason: 'Verify matric spelling' })
      .expect(200);

    // 4. Student resubmit -> PENDING
    await request(ctx.server)
      .post('/api/v1/me/profile/submit')
      .set('Authorization', `Bearer ${stuUser.accessToken}`)
      .expect(200);

    // 5. Admin approve -> APPROVED
    await request(ctx.server)
      .post(`/api/v1/students/${studentId}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    // 6. Admin deactivate -> INACTIVE
    await request(ctx.server)
      .patch(`/api/v1/students/${studentId}/status`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ status: RecordStatus.INACTIVE, reason: 'Audit suspension' })
      .expect(200);

    // Non-admin rejected, invalid entity/UUID 400, nonexistent ID 404
    await request(ctx.server).get(`/api/v1/records/student/${studentId}/history`).expect(401);
    await request(ctx.server)
      .get(`/api/v1/records/student/${studentId}/history`)
      .set('Authorization', `Bearer ${stuUser.accessToken}`)
      .expect(403);
    await request(ctx.server)
      .get(`/api/v1/records/unknown/${studentId}/history`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(400);
    await request(ctx.server)
      .get('/api/v1/records/student/not-a-uuid/history')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(400);
    await request(ctx.server)
      .get('/api/v1/records/student/00000000-0000-4000-8000-000000000000/history')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(404);

    // Fetch chronological record history
    const histRes = await request(ctx.server)
      .get(`/api/v1/records/student/${studentId}/history`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    const actions = (histRes.body as { data: Array<{ action: string }> }).data.map(
      (entry) => entry.action,
    );
    expect(actions).toEqual([
      'PUT /api/v1/me/profile',
      'POST /api/v1/me/photo/upload-url',
      'POST /api/v1/me/photo/confirm',
      'POST /api/v1/me/profile/submit',
      `POST /api/v1/students/${studentId}/return`,
      'POST /api/v1/me/profile/submit',
      `POST /api/v1/students/${studentId}/approve`,
      `PATCH /api/v1/students/${studentId}/status`,
    ]);

    const entries = (
      histRes.body as {
        data: Array<{
          action: string;
          userEmail: string | null;
          before: { status?: string } | null;
          after: { status?: string } | null;
        }>;
      }
    ).data;
    const deactivateEntry = entries[entries.length - 1];
    expect(deactivateEntry.before?.status).toBe('APPROVED');
    expect(deactivateEntry.after?.status).toBe('INACTIVE');
    expect(deactivateEntry.userEmail).toBe(process.env.SEED_ADMIN_EMAIL!.toLowerCase());

    // Extra filters on GET /audit-logs (method + q)
    const filteredAudit = await request(ctx.server)
      .get('/api/v1/audit-logs?method=PATCH&q=status')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect((filteredAudit.body as { meta: { total: number } }).meta.total).toBe(1);
  });
});
