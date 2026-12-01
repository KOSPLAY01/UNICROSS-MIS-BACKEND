import { AddressInfo } from 'net';
import { runLoadSuite } from '../../scripts/load-test';
import {
  BloodGroup,
  CardStatus,
  HolderType,
  OrgUnitType,
  RecordStatus,
  Sex,
} from '../../src/generated/prisma/client';
import { createTestApp, registerVerifyAndLogin, TestAppContext } from './test-app.helper';

describe('Load Test CI Smoke (e2e)', () => {
  let ctx: TestAppContext;
  let baseUrl: string;

  beforeAll(async () => {
    ctx = await createTestApp({
      envOverrides: {
        THROTTLE_LOGIN_LIMIT: '500',
        THROTTLE_AUTH_SENSITIVE_LIMIT: '500',
        THROTTLE_ID_CHECK_LIMIT: '500',
        THROTTLE_VERIFY_LIMIT: '500',
      },
    });
    await ctx.app.listen(0, '127.0.0.1');
    const httpServer = ctx.app.getHttpServer() as { address: () => AddressInfo };
    const addr = httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise((r) => setTimeout(r, 150));
    await ctx.close();
  });

  it('passes smoke autocannon benchmarks for login, list, search, verify, and virtual card', async () => {
    await ctx.resetDb();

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
    const session = await ctx.prisma.academicSession.create({
      data: {
        label: '2026/2027',
        startYear: 2026,
        startDate: new Date('2026-10-01'),
        isCurrent: true,
      },
    });

    const stuUser = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'smoke.load@unicross.edu.ng',
      password: 'SmokeLoadPass#2026',
    });
    const userRow = await ctx.prisma.user.findUniqueOrThrow({ where: { id: stuUser.userId } });
    await ctx.prisma.student.update({
      where: { id: userRow.studentId! },
      data: {
        matricNumber: 'UNI/SMK/2026/001',
        firstName: 'TargetSurname',
        lastName: 'Student',
        phone: '+2348030001111',
        sex: Sex.FEMALE,
        bloodGroup: BloodGroup.O_POS,
        campus: { connect: { id: campus.id } },
        programme: { connect: { id: prog.id } },
        entryMode: { connect: { id: utme.id } },
        entrySession: { connect: { id: session.id } },
        level: 200,
        status: RecordStatus.APPROVED,
      },
    });

    const verifyToken = 'smokeLoadToken1234567';
    await ctx.prisma.idCard.create({
      data: {
        holderType: HolderType.STUDENT,
        studentId: userRow.studentId!,
        cardNumber: 'UCS-000001',
        token: verifyToken,
        status: CardStatus.ACTIVE,
        expiryYear: 2030,
      },
    });

    const results = await runLoadSuite({
      baseUrl,
      adminEmail: process.env.SEED_ADMIN_EMAIL!,
      adminPassword: process.env.SEED_ADMIN_PASSWORD!,
      studentEmail: 'smoke.load@unicross.edu.ng',
      studentPassword: 'SmokeLoadPass#2026',
      verifyToken,
      campusId: campus.id,
      searchQuery: 'TargetSurname',
      smoke: true,
    });

    expect(results).toHaveLength(5);
    for (const r of results) {
      expect(r.non2xx).toBe(0);
      expect(r.errors).toBe(0);
      expect(r.timeouts).toBe(0);
    }
  }, 60000);
});
