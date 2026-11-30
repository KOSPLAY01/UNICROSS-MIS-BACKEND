import { EventEmitter2 } from '@nestjs/event-emitter';
import ExcelJS from 'exceljs';
import request from 'supertest';
import {
  GuardianRelationship,
  MaritalStatus,
  OrgUnitType,
  RankTrack,
  RecordStatus,
  Sex,
  StaffType,
} from '../../src/generated/prisma/client';
import { RECORD_APPROVED_EVENT } from '../../src/records/admin-records.service';
import {
  createTestApp,
  loginAndGetToken,
  registerVerifyAndLogin,
  TestAppContext,
} from './test-app.helper';

describe('Admin Records, Approvals, Status & Exports (e2e)', () => {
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

  async function seedRefs() {
    const campusA = await ctx.prisma.campus.create({ data: { name: 'Campus A' } });
    const campusB = await ctx.prisma.campus.create({ data: { name: 'Campus B' } });
    const facSci = await ctx.prisma.orgUnit.create({
      data: { name: 'Science', type: OrgUnitType.FACULTY, campusId: campusA.id },
    });
    const facEng = await ctx.prisma.orgUnit.create({
      data: { name: 'Engineering', type: OrgUnitType.FACULTY, campusId: campusB.id },
    });
    const deptCsc = await ctx.prisma.orgUnit.create({
      data: {
        name: 'Computer Science',
        type: OrgUnitType.DEPARTMENT,
        parentId: facSci.id,
        campusId: campusA.id,
      },
    });
    const deptCiv = await ctx.prisma.orgUnit.create({
      data: {
        name: 'Civil Engineering',
        type: OrgUnitType.DEPARTMENT,
        parentId: facEng.id,
        campusId: campusB.id,
      },
    });
    const progCsc = await ctx.prisma.programme.create({
      data: { name: 'B.Sc. Computer Science', departmentId: deptCsc.id },
    });
    const progCiv = await ctx.prisma.programme.create({
      data: { name: 'B.Eng. Civil', departmentId: deptCiv.id },
    });
    const utme = await ctx.prisma.entryMode.findUniqueOrThrow({ where: { code: 'UTME' } });
    const de = await ctx.prisma.entryMode.findUniqueOrThrow({ where: { code: 'DIRECT_ENTRY' } });

    await ctx.prisma.programmeEntryRule.createMany({
      data: [
        { programmeId: progCsc.id, entryModeId: utme.id, startLevel: 100, durationYears: 4 },
        { programmeId: progCsc.id, entryModeId: de.id, startLevel: 200, durationYears: 3 },
        { programmeId: progCiv.id, entryModeId: utme.id, startLevel: 100, durationYears: 5 },
      ],
    });

    const oldSess = await ctx.prisma.academicSession.create({
      data: { label: '2020/2021', startYear: 2020, startDate: new Date('2020-10-01') },
    });
    const curSess = await ctx.prisma.academicSession.create({
      data: {
        label: '2026/2027',
        startYear: 2026,
        startDate: new Date('2026-10-01'),
        isCurrent: true,
      },
    });

    const states = await ctx.prisma.state.findMany({
      take: 2,
      orderBy: { name: 'asc' },
      include: { lgas: { take: 1, orderBy: { name: 'asc' } } },
    });

    const acadRank = await ctx.prisma.rank.create({
      data: {
        name: 'Professor',
        track: RankTrack.ACADEMIC,
        salaryStructure: 'CONUASS',
        gradeLevel: '7',
      },
    });
    const catPerm = await ctx.prisma.staffCategory.findUniqueOrThrow({
      where: { code: 'PERMANENT' },
    });

    return {
      campusA,
      campusB,
      facSci,
      facEng,
      deptCsc,
      deptCiv,
      progCsc,
      progCiv,
      utme,
      de,
      oldSess,
      curSess,
      stateA: states[0],
      lgaA: states[0].lgas[0],
      stateB: states[1],
      lgaB: states[1].lgas[0],
      acadRank,
      catPerm,
    };
  }

  it('enforces 401/403 across admin record routes and 404 for missing records', async () => {
    const student = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'nonadmin@unicross.edu.ng',
    });
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    await request(ctx.server).get('/api/v1/students').expect(401);
    await request(ctx.server)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(403);
    await request(ctx.server)
      .get('/api/v1/staff')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(403);

    await request(ctx.server)
      .get('/api/v1/students/11111111-1111-4111-8111-111111111111')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(404);
  });

  it('supports admin create, hierarchy filtering, search, sorting, status toggle, and exports', async () => {
    const refs = await seedRefs();
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    // Create 2 students in different faculties, sessions, and entry modes
    const createS1 = await request(ctx.server)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        matricNumber: 'UNI/CSC/2026/100',
        firstName: 'Zainab',
        lastName: 'Musa',
        phone: '08031110001',
        email: 'zainab@unicross.edu.ng',
        address: '1 Main St',
        sex: Sex.FEMALE,
        maritalStatus: MaritalStatus.SINGLE,
        bloodGroup: 'O+',
        campusId: refs.campusA.id,
        programmeId: refs.progCsc.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.curSess.id,
        stateId: refs.stateA.id,
        lgaId: refs.lgaA.id,
        guardians: [
          {
            name: 'Musa Sr',
            phone: '08031110002',
            address: '1 Main St',
            relationship: GuardianRelationship.FATHER,
          },
        ],
      })
      .expect(201);
    const s1 = createS1.body as { id: string; status: string; extraYears: number };
    expect(s1.status).toBe('APPROVED');
    expect(s1.extraYears).toBe(0);

    const createS2 = await request(ctx.server)
      .post('/api/v1/students')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        matricNumber: 'UNI/CIV/2020/200',
        firstName: 'Chidi',
        lastName: 'Oke',
        phone: '08032220001',
        email: 'chidi@unicross.edu.ng',
        address: '2 Civil Rd',
        sex: Sex.MALE,
        maritalStatus: MaritalStatus.MARRIED,
        bloodGroup: 'A+',
        campusId: refs.campusB.id,
        programmeId: refs.progCiv.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.oldSess.id,
        level: 500,
        stateId: refs.stateB.id,
        lgaId: refs.lgaB.id,
      })
      .expect(201);
    const s2 = createS2.body as { id: string; extraYears: number };
    expect(s2.extraYears).toBe(2);

    // Filters: faculty, campus, extraYear, search q, combined
    const facRes = await request(ctx.server)
      .get('/api/v1/students')
      .query({ facultyId: refs.facSci.id })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect((facRes.body as { meta: { total: number } }).meta.total).toBe(1);

    const extraRes = await request(ctx.server)
      .get('/api/v1/students')
      .query({ extraYear: 'true', q: 'Chidi' })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect((extraRes.body as { data: Array<{ id: string }> }).data.map((r) => r.id)).toEqual([
      s2.id,
    ]);

    // Deactivate & reactivate status
    const deactRes = await request(ctx.server)
      .patch(`/api/v1/students/${s1.id}/status`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ status: 'INACTIVE', reason: 'Graduated' })
      .expect(200);
    expect((deactRes.body as { status: string; statusReason: string }).status).toBe('INACTIVE');
    expect((deactRes.body as { statusReason: string }).statusReason).toBe('Graduated');

    const reactRes = await request(ctx.server)
      .patch(`/api/v1/students/${s1.id}/status`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ status: 'APPROVED' })
      .expect(200);
    expect((reactRes.body as { status: string }).status).toBe('APPROVED');

    // Create Staff & filter by faculty hierarchy
    const staffCreate = await request(ctx.server)
      .post('/api/v1/staff')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        computerNumber: 'STF/CSC/001',
        firstName: 'Uche',
        surname: 'Nnamdi',
        phone: '08035550001',
        email: 'uche@unicross.edu.ng',
        sex: Sex.MALE,
        bloodGroup: 'B+',
        dateOfBirth: '1980-03-15',
        staffType: StaffType.ACADEMIC,
        categoryId: refs.catPerm.id,
        campusId: refs.campusA.id,
        orgUnitId: refs.deptCsc.id,
        rankId: refs.acadRank.id,
        firstAppointmentDate: '2012-09-01',
        areaOfSpecialization: 'AI',
        stateId: refs.stateA.id,
        lgaId: refs.lgaA.id,
      })
      .expect(201);
    const staffId = (staffCreate.body as { id: string }).id;

    const staffFacRes = await request(ctx.server)
      .get('/api/v1/staff')
      .query({ facultyId: refs.facSci.id, staffType: StaffType.ACADEMIC })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect((staffFacRes.body as { data: Array<{ id: string }> }).data.map((r) => r.id)).toEqual([
      staffId,
    ]);

    // Export filtered students -> poll GET /jobs/:id until DONE -> read XLSX -> enforce /jobs/:id ownership
    const exportInit = await request(ctx.server)
      .get('/api/v1/students/export')
      .query({ facultyId: refs.facSci.id })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const jobId = (exportInit.body as { jobId: string }).jobId;

    let jobBody: {
      status: string;
      processedCount: number;
      downloadUrl: string;
    } | null = null;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const jobStatusRes = await request(ctx.server)
        .get(`/api/v1/jobs/${jobId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      jobBody = jobStatusRes.body as {
        status: string;
        processedCount: number;
        downloadUrl: string;
      };
      if (jobBody.status === 'DONE' || jobBody.status === 'FAILED') {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    expect(jobBody?.status).toBe('DONE');
    expect(jobBody?.processedCount).toBe(1);
    expect(decodeURIComponent(jobBody?.downloadUrl ?? '')).toContain(
      `exports/students/${jobId}.xlsx`,
    );

    // Parse exported XLSX from memory storage and assert exact filtered row
    const jobRow = await ctx.prisma.job.findUniqueOrThrow({ where: { id: jobId } });
    const xlsxBuffer = await ctx.storage.getObjectBuffer(jobRow.resultFileKey!);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuffer as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet('Students')!;
    expect(ws.rowCount).toBe(2); // header + 1 filtered student
    expect(ws.getRow(2).getCell(1).value).toBe('UNI/CSC/2026/100');

    // Non-owner student cannot read admin's job
    const randomStudent = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'nosy@unicross.edu.ng',
    });
    await request(ctx.server)
      .get(`/api/v1/jobs/${jobId}`)
      .set('Authorization', `Bearer ${randomStudent.accessToken}`)
      .expect(403);
  });

  it('runs approval, return/resubmit, bulk approve, emits events, writes audit logs, and sends emails', async () => {
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    const p1 = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/PND/001',
        firstName: 'Pending',
        lastName: 'One',
        email: 'p1@unicross.edu.ng',
        status: RecordStatus.PENDING,
        submittedAt: new Date(),
      },
    });
    const p2 = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/PND/002',
        firstName: 'Pending',
        lastName: 'Two',
        email: 'p2@unicross.edu.ng',
        status: RecordStatus.PENDING,
        submittedAt: new Date(),
      },
    });
    const draft = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/DRF/003',
        status: RecordStatus.DRAFT,
      },
    });

    // Return requires reason
    await request(ctx.server)
      .post(`/api/v1/students/${p1.id}/return`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ reason: 'ab' })
      .expect(400);

    // Return p1 -> sends email & sets RETURNED
    ctx.mail.clearCaptured();
    const returnRes = await request(ctx.server)
      .post(`/api/v1/students/${p1.id}/return`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ reason: 'Blurred photo' })
      .expect(200);
    expect((returnRes.body as { status: string; returnReason: string }).status).toBe('RETURNED');
    expect(ctx.mail.getCapturedMessages().some((m) => m.kind === 'RECORD_RETURNED')).toBe(true);

    // Approve non-PENDING fails with 409
    await request(ctx.server)
      .post(`/api/v1/students/${p1.id}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(409);

    // Listen for record.approved event during bulk-approve
    const emitter = ctx.app.get(EventEmitter2);
    const emitted: unknown[] = [];
    const listener = (payload: unknown) => {
      emitted.push(payload);
    };
    emitter.on(RECORD_APPROVED_EVENT, listener);

    ctx.mail.clearCaptured();
    const bulkRes = await request(ctx.server)
      .post('/api/v1/students/bulk-approve')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        ids: [p2.id, draft.id, '11111111-1111-4111-8111-111111111111'],
      })
      .expect(200);

    emitter.off(RECORD_APPROVED_EVENT, listener);

    const bulkBody = bulkRes.body as {
      approvedCount: number;
      results: Array<{ id: string; status: string }>;
    };
    expect(bulkBody.approvedCount).toBe(1);
    expect(bulkBody.results.map((r) => r.status)).toEqual(['APPROVED', 'SKIPPED', 'NOT_FOUND']);
    expect(emitted).toHaveLength(1);
    expect(ctx.mail.getCapturedMessages().some((m) => m.kind === 'RECORD_APPROVED')).toBe(true);

    // Audit rows written for return & bulk-approve
    const audits = await ctx.prisma.auditLog.findMany({
      where: { entity: 'Student' },
    });
    expect(audits.length).toBeGreaterThanOrEqual(2);
  });
});
