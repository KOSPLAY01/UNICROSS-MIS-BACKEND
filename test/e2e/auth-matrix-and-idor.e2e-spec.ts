import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import request from 'supertest';
import { buildSwaggerDocument } from '../../src/app.setup';
import { IS_PUBLIC_KEY, ROLES_KEY } from '../../src/common/decorators/roles.decorator';
import {
  BloodGroup,
  CardStatus,
  DuplicatePolicy,
  HolderType,
  ImportStage,
  ImportType,
  JobStatus,
  JobType,
  OrgUnitType,
  ProgressionTrigger,
  RankTrack,
  RecordStatus,
  Role,
  RunStatus,
  Sex,
  StaffType,
} from '../../src/generated/prisma/client';
import {
  createTestApp,
  loginAndGetToken,
  registerVerifyAndLogin,
  TestAppContext,
} from './test-app.helper';

const DUMMY_UUID = '00000000-0000-4000-8000-000000000000';

const METHOD_NUMBER_TO_HTTP: Record<number, 'get' | 'post' | 'put' | 'delete' | 'patch'> = {
  [RequestMethod.GET]: 'get',
  [RequestMethod.POST]: 'post',
  [RequestMethod.PUT]: 'put',
  [RequestMethod.DELETE]: 'delete',
  [RequestMethod.PATCH]: 'patch',
};

function normalizePath(parts: string[]): string {
  const joined = parts
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  // Convert Express :param -> OpenAPI {param}
  return (
    '/' +
    joined.replace(/:([A-Za-z0-9_]+)/g, '{$1}')
  );
}

function fillPathParams(openApiPath: string): string {
  return openApiPath
    .replace('{type}', 'campuses')
    .replace('{entity}', 'student')
    .replace('{token}', 'nonexistent-token-check')
    .replace('{entryModeId}', DUMMY_UUID)
    .replace(/\{[^}]+\}/g, DUMMY_UUID);
}

describe('Authorization Matrix & Cross-User IDOR (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp({
      envOverrides: {
        THROTTLE_LOGIN_LIMIT: '500',
        THROTTLE_AUTH_SENSITIVE_LIMIT: '500',
        THROTTLE_ID_CHECK_LIMIT: '500',
        THROTTLE_VERIFY_LIMIT: '500',
      },
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    await ctx.resetDb();
  });

  it('enforces 401 without token and 403 for disallowed roles across every route in OpenAPI & controller metadata', async () => {
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );
    const student = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'matrix.student@unicross.edu.ng',
    });
    const staff = await registerVerifyAndLogin(ctx, {
      type: 'staff',
      email: 'matrix.staff@unicross.edu.ng',
    });

    // 1. Collect authoritative guard metadata from all NestJS controllers
    const modulesContainer = ctx.app.get(ModulesContainer);
    const reflector = ctx.app.get(Reflector);
    const scanner = new MetadataScanner();

    const metadataByRoute = new Map<
      string,
      { isPublic: boolean; roles: Role[] | undefined }
    >();

    for (const moduleRef of modulesContainer.values()) {
      for (const wrapper of moduleRef.controllers.values()) {
        const instance = wrapper.instance as object | undefined;
        const metatype = wrapper.metatype;
        if (!instance || !metatype) continue;

        const ctrlPath = (Reflect.getMetadata(PATH_METADATA, metatype) as string) ?? '';
        const prototype = Object.getPrototypeOf(instance) as object;

        for (const methodName of scanner.getAllMethodNames(prototype)) {
          const handler = (prototype as Record<string, unknown>)[methodName];
          if (typeof handler !== 'function') continue;

          const reqMethodNum = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
          const httpMethod =
            reqMethodNum !== undefined ? METHOD_NUMBER_TO_HTTP[reqMethodNum] : undefined;
          if (!httpMethod) continue;

          const routePath = (Reflect.getMetadata(PATH_METADATA, handler) as string) ?? '';
          const fullOpenApiPath = normalizePath(['api/v1', ctrlPath, routePath]);

          const isPublic = Boolean(
            reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [handler, metatype]),
          );
          const roles = reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
            handler,
            metatype,
          ]);

          metadataByRoute.set(`${httpMethod.toUpperCase()} ${fullOpenApiPath}`, {
            isPublic,
            roles,
          });
        }
      }
    }

    // 2. Verify every non-internal OpenAPI route matches guard metadata and passes live 401/403 checks
    const doc = buildSwaggerDocument(ctx.app);
    let checkedRoutes = 0;

    for (const [openApiPath, pathItem] of Object.entries(doc.paths)) {
      const methods = ['get', 'post', 'put', 'patch', 'delete'] as const;
      for (const method of methods) {
        const op = pathItem[method];
        if (!op) continue;

        const key = `${method.toUpperCase()} ${openApiPath}`;
        const meta = metadataByRoute.get(key);
        expect(meta).toBeDefined();

        const desc = op.description ?? '';
        if (meta!.isPublic) {
          expect(desc).toContain('Access: Public');
          continue;
        }

        const targetUrl = fillPathParams(openApiPath);
        checkedRoutes += 1;

        // Every protected route must reject unauthenticated requests with 401
        const unauthRes = await request(ctx.server)[method](targetUrl);
        expect(unauthRes.status).toBe(401);

        const allowedRoles = meta!.roles ?? [Role.ADMIN, Role.STUDENT, Role.STAFF];
        if (desc.includes('Access: Admin')) {
          expect(allowedRoles).toEqual([Role.ADMIN]);
        } else if (desc.includes('Access: Me')) {
          expect(allowedRoles).toEqual([Role.STUDENT, Role.STAFF]);
        }

        const roleTokens: Array<{ role: Role; token: string }> = [
          { role: Role.ADMIN, token: admin.accessToken },
          { role: Role.STUDENT, token: student.accessToken },
          { role: Role.STAFF, token: staff.accessToken },
        ];

        for (const caller of roleTokens) {
          if (!allowedRoles.includes(caller.role)) {
            const forbiddenRes = await request(ctx.server)
              [method](targetUrl)
              .set('Authorization', `Bearer ${caller.token}`);
            expect(forbiddenRes.status).toBe(403);
          }
        }
      }
    }

    // Sanity check that the matrix covered the full protected API surface
    expect(checkedRoutes).toBeGreaterThanOrEqual(55);
  });

  it('prevents cross-user IDOR across every ID-based endpoint for students and staff', async () => {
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
    const cat = await ctx.prisma.staffCategory.findUniqueOrThrow({ where: { code: 'PERMANENT' } });
    const rank = await ctx.prisma.rank.create({
      data: {
        name: 'Senior Lecturer',
        track: RankTrack.ACADEMIC,
        salaryStructure: 'CONUASS',
        gradeLevel: '5',
      },
    });

    const studentA = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'idor.student.a@unicross.edu.ng',
    });
    const studentB = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'idor.student.b@unicross.edu.ng',
    });
    const staffA = await registerVerifyAndLogin(ctx, {
      type: 'staff',
      email: 'idor.staff.a@unicross.edu.ng',
    });
    const staffB = await registerVerifyAndLogin(ctx, {
      type: 'staff',
      email: 'idor.staff.b@unicross.edu.ng',
    });

    const userRowB = await ctx.prisma.user.findUniqueOrThrow({ where: { id: studentB.userId } });
    const staffUserRowB = await ctx.prisma.user.findUniqueOrThrow({ where: { id: staffB.userId } });
    const studentBId = userRowB.studentId!;
    const staffBId = staffUserRowB.staffId!;

    await ctx.prisma.student.update({
      where: { id: studentBId },
      data: {
        matricNumber: 'UNI/IDOR/B/001',
        firstName: 'SecretVictim',
        lastName: 'StudentB',
        phone: '+2348039991111',
        bloodGroup: BloodGroup.O_POS,
        sex: Sex.FEMALE,
        campus: { connect: { id: campus.id } },
        programme: { connect: { id: prog.id } },
        entryMode: { connect: { id: utme.id } },
        entrySession: { connect: { id: session.id } },
        status: RecordStatus.APPROVED,
      },
    });
    await ctx.prisma.staff.update({
      where: { id: staffBId },
      data: {
        computerNumber: 'CT/IDOR/B/001',
        firstName: 'SecretVictim',
        surname: 'StaffB',
        phone: '+2348039992222',
        bloodGroup: BloodGroup.A_POS,
        sex: Sex.MALE,
        staffType: StaffType.ACADEMIC,
        campus: { connect: { id: campus.id } },
        orgUnit: { connect: { id: dept.id } },
        category: { connect: { id: cat.id } },
        rank: { connect: { id: rank.id } },
        status: RecordStatus.APPROVED,
      },
    });

    const cardB = await ctx.prisma.idCard.create({
      data: {
        holderType: HolderType.STUDENT,
        studentId: studentBId,
        cardNumber: 'UCS-990001',
        token: 'idorSecretToken123456',
        status: CardStatus.ACTIVE,
        expiryYear: 2030,
      },
    });

    const adminUser = await ctx.prisma.user.findFirstOrThrow({ where: { role: Role.ADMIN } });
    const genericJob = await ctx.prisma.job.create({
      data: {
        type: JobType.EXPORT,
        status: JobStatus.DONE,
        payload: {},
        createdById: adminUser.id,
      },
    });
    const batchJob = await ctx.prisma.job.create({
      data: {
        type: JobType.CARD_BATCH,
        status: JobStatus.DONE,
        payload: {},
        createdById: adminUser.id,
      },
    });
    const cardBatch = await ctx.prisma.idCardBatch.create({
      data: {
        jobId: batchJob.id,
        filter: {},
        status: JobStatus.DONE,
        requestedById: adminUser.id,
      },
    });
    const importRawJob = await ctx.prisma.job.create({
      data: {
        type: JobType.IMPORT,
        status: JobStatus.DONE,
        payload: {},
        createdById: adminUser.id,
      },
    });
    const importJob = await ctx.prisma.importJob.create({
      data: {
        jobId: importRawJob.id,
        type: ImportType.STUDENTS,
        duplicatePolicy: DuplicatePolicy.SKIP,
        fileKey: 'tmp/imports/idor.csv',
        stage: ImportStage.DONE,
        createdById: adminUser.id,
      },
    });
    const progRun = await ctx.prisma.progressionRun.create({
      data: {
        sessionId: session.id,
        status: RunStatus.COMPLETED,
        trigger: ProgressionTrigger.USER,
        triggeredById: adminUser.id,
      },
    });

    const idorChecks: Array<{ method: 'get' | 'post' | 'patch' | 'delete'; url: string }> = [
      { method: 'get', url: `/api/v1/students/${studentBId}` },
      { method: 'patch', url: `/api/v1/students/${studentBId}` },
      { method: 'patch', url: `/api/v1/students/${studentBId}/status` },
      { method: 'post', url: `/api/v1/students/${studentBId}/approve` },
      { method: 'post', url: `/api/v1/students/${studentBId}/return` },
      { method: 'patch', url: `/api/v1/students/${studentBId}/level` },
      { method: 'post', url: `/api/v1/students/${studentBId}/hold-back` },
      { method: 'delete', url: `/api/v1/students/${studentBId}/hold-back` },
      { method: 'get', url: `/api/v1/students/${studentBId}/level-history` },
      { method: 'post', url: `/api/v1/students/${studentBId}/photo/upload-url` },
      { method: 'post', url: `/api/v1/students/${studentBId}/photo/confirm` },
      { method: 'get', url: `/api/v1/staff/${staffBId}` },
      { method: 'patch', url: `/api/v1/staff/${staffBId}` },
      { method: 'patch', url: `/api/v1/staff/${staffBId}/status` },
      { method: 'post', url: `/api/v1/staff/${staffBId}/approve` },
      { method: 'post', url: `/api/v1/staff/${staffBId}/return` },
      { method: 'post', url: `/api/v1/staff/${staffBId}/photo/upload-url` },
      { method: 'post', url: `/api/v1/staff/${staffBId}/photo/confirm` },
      { method: 'get', url: `/api/v1/id-cards/${cardB.id}/pdf` },
      { method: 'post', url: `/api/v1/id-cards/${cardB.id}/revoke` },
      { method: 'post', url: `/api/v1/id-cards/${cardB.id}/reissue` },
      { method: 'get', url: `/api/v1/id-cards/batches/${cardBatch.id}` },
      { method: 'get', url: `/api/v1/id-cards/batches/${cardBatch.id}/download` },
      { method: 'get', url: `/api/v1/jobs/${genericJob.id}` },
      { method: 'get', url: `/api/v1/imports/${importJob.id}` },
      { method: 'get', url: `/api/v1/imports/${importJob.id}/rows` },
      { method: 'post', url: `/api/v1/imports/${importJob.id}/commit` },
      { method: 'get', url: `/api/v1/imports/${importJob.id}/report` },
      { method: 'post', url: `/api/v1/progression/runs/${progRun.id}/undo` },
      { method: 'get', url: `/api/v1/records/student/${studentBId}/history` },
      { method: 'get', url: `/api/v1/records/staff/${staffBId}/history` },
      { method: 'get', url: `/api/v1/records/id-card/${cardB.id}/history` },
    ];

    for (const caller of [studentA, staffA]) {
      for (const check of idorChecks) {
        const res = await request(ctx.server)
          [check.method](check.url)
          .set('Authorization', `Bearer ${caller.accessToken}`);
        expect([403, 404]).toContain(res.status);
        const serialized = JSON.stringify(res.body);
        expect(serialized).not.toContain('SecretVictim');
        expect(serialized).not.toContain('UNI/IDOR/B/001');
        expect(serialized).not.toContain('CT/IDOR/B/001');
        expect(serialized).not.toContain('UCS-990001');
      }
    }

    // Attempt mass-assignment / ID tampering on /me/* endpoints
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${studentA.accessToken}`)
      .send({ id: studentBId, firstName: 'SelfOnly' })
      .expect(400);

    const ownProfile = await request(ctx.server)
      .get(`/api/v1/me/profile?id=${studentBId}&studentId=${studentBId}`)
      .set('Authorization', `Bearer ${studentA.accessToken}`)
      .expect(200);
    expect((ownProfile.body as { student: { id: string } }).student.id).not.toBe(studentBId);
  });
});
