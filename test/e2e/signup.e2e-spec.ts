import request from 'supertest';
import { OrgUnitType, RankTrack } from '../../src/generated/prisma/client';
import {
  createTestApp,
  loginAndGetToken,
  registerVerifyAndLogin,
  TestAppContext,
} from './test-app.helper';

describe('Signup Options & ID Check (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp({
      envOverrides: {
        THROTTLE_ID_CHECK_LIMIT: '4',
        THROTTLE_ID_CHECK_TTL_MS: '60000',
      },
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    await ctx.resetDb();
  });

  it('returns filtered active options with Cache-Control and enforces roles', async () => {
    const activeCampus = await ctx.prisma.campus.create({
      data: { name: 'Calabar Main Campus', code: 'CAL' },
    });
    const retiredCampus = await ctx.prisma.campus.create({
      data: { name: 'Retired Campus', code: 'RET', isActive: false, retiredAt: new Date() },
    });

    const activeFaculty = await ctx.prisma.orgUnit.create({
      data: { name: 'Physical Sciences', type: OrgUnitType.FACULTY, campusId: activeCampus.id },
    });
    const retiredFaculty = await ctx.prisma.orgUnit.create({
      data: {
        name: 'Retired Faculty',
        type: OrgUnitType.FACULTY,
        campusId: retiredCampus.id,
        isActive: false,
        retiredAt: new Date(),
      },
    });

    const activeDept = await ctx.prisma.orgUnit.create({
      data: {
        name: 'Computer Science',
        type: OrgUnitType.DEPARTMENT,
        parentId: activeFaculty.id,
        campusId: activeCampus.id,
      },
    });
    const deptUnderRetiredFaculty = await ctx.prisma.orgUnit.create({
      data: {
        name: 'Orphan Dept',
        type: OrgUnitType.DEPARTMENT,
        parentId: retiredFaculty.id,
      },
    });

    const entryModeUtme = await ctx.prisma.entryMode.findUniqueOrThrow({ where: { code: 'UTME' } });

    const activeProg = await ctx.prisma.programme.create({
      data: { name: 'B.Sc. Computer Science', departmentId: activeDept.id },
    });
    await ctx.prisma.programmeEntryRule.create({
      data: {
        programmeId: activeProg.id,
        entryModeId: entryModeUtme.id,
        startLevel: 100,
        durationYears: 4,
      },
    });

    const retiredProg = await ctx.prisma.programme.create({
      data: {
        name: 'Retired Programme',
        departmentId: deptUnderRetiredFaculty.id,
        isActive: false,
        retiredAt: new Date(),
      },
    });
    await ctx.prisma.programmeEntryRule.create({
      data: {
        programmeId: retiredProg.id,
        entryModeId: entryModeUtme.id,
        startLevel: 100,
        durationYears: 4,
      },
    });

    await ctx.prisma.academicSession.create({
      data: {
        label: '2026/2027',
        startYear: 2026,
        startDate: new Date('2026-10-01'),
        isCurrent: true,
      },
    });

    await ctx.prisma.rank.create({
      data: {
        name: 'Lecturer I',
        track: RankTrack.ACADEMIC,
        salaryStructure: 'CONUASS',
        gradeLevel: '4',
      },
    });
    await ctx.prisma.rank.create({
      data: {
        name: 'Retired Rank',
        track: RankTrack.ACADEMIC,
        salaryStructure: 'CONUASS',
        gradeLevel: '1',
        isActive: false,
        retiredAt: new Date(),
      },
    });

    await request(ctx.server).get('/api/v1/signup/options').expect(401);

    const adminLogin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );
    await request(ctx.server)
      .get('/api/v1/signup/options')
      .set('Authorization', `Bearer ${adminLogin.accessToken}`)
      .expect(403);

    const studentAuth = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'opt-student@unicross.edu.ng',
    });

    const studentRes = await request(ctx.server)
      .get('/api/v1/signup/options')
      .set('Authorization', `Bearer ${studentAuth.accessToken}`)
      .expect(200);

    expect(studentRes.headers['cache-control']).toContain('max-age=');
    const studentBody = studentRes.body as {
      type: string;
      campuses: Array<{ id: string }>;
      departments: Array<{ id: string }>;
      programmes: Array<{ id: string; entryRules: Array<{ finalLevel: number }> }>;
      states: Array<{ id: string; lgas: Array<{ id: string }> }>;
      ranks?: unknown;
      enums: Record<string, string[]>;
    };

    expect(studentBody.type).toBe('STUDENT');
    expect(studentBody.ranks).toBeUndefined();
    expect(studentBody.campuses.map((c) => c.id)).toEqual([activeCampus.id]);
    expect(studentBody.departments.map((d) => d.id)).toEqual([activeDept.id]);
    expect(studentBody.programmes.map((p) => p.id)).toEqual([activeProg.id]);
    expect(studentBody.programmes[0].entryRules[0].finalLevel).toBe(400);
    expect(studentBody.states.length).toBe(37);
    expect(studentBody.enums.bloodGroup).toContain('O+');

    // Verify every LGA belongs to its state in DB
    const lgaToState = new Map(
      (await ctx.prisma.lga.findMany({ select: { id: true, stateId: true } })).map((l) => [
        l.id,
        l.stateId,
      ]),
    );
    for (const st of studentBody.states) {
      for (const lga of st.lgas) {
        expect(lgaToState.get(lga.id)).toBe(st.id);
      }
    }

    const staffAuth = await registerVerifyAndLogin(ctx, {
      type: 'staff',
      email: 'opt-staff@unicross.edu.ng',
    });

    const staffRes = await request(ctx.server)
      .get('/api/v1/signup/options')
      .set('Authorization', `Bearer ${staffAuth.accessToken}`)
      .expect(200);

    const staffBody = staffRes.body as {
      type: string;
      programmes?: unknown;
      ranks: Array<{ name: string }>;
      staffCategories: Array<{ name: string }>;
    };
    expect(staffBody.type).toBe('STAFF');
    expect(staffBody.programmes).toBeUndefined();
    expect(staffBody.ranks.map((r) => r.name)).toEqual(['Lecturer I']);
    expect(staffBody.staffCategories.length).toBeGreaterThanOrEqual(1);
  });

  it('checks FREE, TAKEN, CLAIMABLE without exposing PII and enforces rate limits', async () => {
    const claimedStudent = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'taken-student@unicross.edu.ng',
    });
    const claimedUser = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: claimedStudent.userId },
      select: { studentId: true },
    });
    await ctx.prisma.student.update({
      where: { id: claimedUser.studentId! },
      data: { matricNumber: 'UNI/2026/001', jambRegNo: '2026999001AA' },
    });

    await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/IMP/2023/777',
        firstName: 'SecretFirst',
        lastName: 'SecretLast',
        email: 'secret-import@unicross.edu.ng',
        importSource: true,
        status: 'APPROVED',
      },
    });

    await ctx.prisma.staff.create({
      data: {
        computerNumber: 'STF/IMP/888',
        firstName: 'SecretStaff',
        surname: 'SecretSurname',
        email: 'staff-import@unicross.edu.ng',
        importSource: true,
        status: 'APPROVED',
      },
    });

    const freeRes = await request(ctx.server)
      .get('/api/v1/signup/check-id')
      .query({ type: 'matricNumber', value: 'UNI/2026/999' })
      .expect(200);
    expect(freeRes.body).toEqual({ status: 'FREE' });

    const takenRes = await request(ctx.server)
      .get('/api/v1/signup/check-id')
      .query({ type: 'matricNumber', value: 'uni/2026/001' })
      .expect(200);
    expect(takenRes.body).toEqual({ status: 'TAKEN' });

    const claimStudentRes = await request(ctx.server)
      .get('/api/v1/signup/check-id')
      .query({ type: 'matricNumber', value: 'UNI/IMP/2023/777' })
      .expect(200);
    expect(claimStudentRes.body).toEqual({ status: 'CLAIMABLE' });
    expect(JSON.stringify(claimStudentRes.body)).not.toContain('Secret');

    const claimStaffRes = await request(ctx.server)
      .get('/api/v1/signup/check-id')
      .query({ type: 'computerNumber', value: 'STF/IMP/888' })
      .expect(200);
    expect(claimStaffRes.body).toEqual({ status: 'CLAIMABLE' });

    // 5th call within TTL triggers 429
    await request(ctx.server)
      .get('/api/v1/signup/check-id')
      .query({ type: 'jambRegNo', value: '2026999001AA' })
      .expect(429);
  });
});
