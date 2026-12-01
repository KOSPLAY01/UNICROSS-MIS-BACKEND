import ExcelJS from 'exceljs';
import * as fs from 'fs';
import request from 'supertest';
import { AppConfigService } from '../../src/config/app-config.service';
import {
  DuplicatePolicy,
  ImportRowStatus,
  ImportStage,
  ImportType,
  JobStatus,
  LevelChangeSource,
  OrgUnitType,
  RankTrack,
  RecordStatus,
} from '../../src/generated/prisma/client';
import { ImportJobHandler } from '../../src/imports/import-job.handler';
import { JobQueue } from '../../src/jobs/job-queue.interface';
import { JobWakeService } from '../../src/jobs/job-wake.service';
import { JobWorker } from '../../src/jobs/job-worker.service';
import {
  buildSampleStaffWorkbook,
  DEFAULT_FIXTURE_NAMES,
  ensureSampleFixtureOnDisk,
} from '../fixtures/sample-workbook.helper';
import {
  createTestApp,
  loginAndGetToken,
  registerVerifyAndLogin,
  TestAppContext,
} from './test-app.helper';

async function waitForImportStage(
  server: TestAppContext['server'],
  token: string,
  importJobId: string,
  targetStages: ImportStage[],
  timeoutMs = 15000,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await request(server)
      .get(`/api/v1/imports/${importJobId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const body = res.body as {
      stage: ImportStage;
      jobStatus: JobStatus;
      error: string | null;
      totalRows: number;
      readyCount: number;
      warningCount: number;
      errorCount: number;
      createdCount: number;
      updatedCount: number;
      skippedCount: number;
      reportFileKey: string | null;
    };
    if (targetStages.includes(body.stage) || body.jobStatus === JobStatus.FAILED) {
      return body;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for import ${importJobId} to reach ${targetStages.join('/')}`);
}

describe('Imports Pipeline (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp({
      envOverrides: {
        JOB_POLL_INTERVAL_MS: '50',
        JOB_STALE_LOCK_MS: '300',
        JOB_MAX_ATTEMPTS: '3',
      },
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    await ctx.resetDb();
  });

  async function seedImportCatalog() {
    const campus = await ctx.prisma.campus.create({
      data: { name: DEFAULT_FIXTURE_NAMES.campusName, code: 'CAL' },
    });
    const faculty = await ctx.prisma.orgUnit.create({
      data: {
        name: DEFAULT_FIXTURE_NAMES.facultyName,
        code: 'FPS',
        type: OrgUnitType.FACULTY,
        campusId: campus.id,
      },
    });
    const dept = await ctx.prisma.orgUnit.create({
      data: {
        name: DEFAULT_FIXTURE_NAMES.departmentName,
        code: 'CSC',
        type: OrgUnitType.DEPARTMENT,
        parentId: faculty.id,
        campusId: campus.id,
      },
    });
    const programme = await ctx.prisma.programme.create({
      data: { name: DEFAULT_FIXTURE_NAMES.programmeName, code: 'BSC-CSC', departmentId: dept.id },
    });
    const utme = await ctx.prisma.entryMode.findUniqueOrThrow({ where: { code: 'UTME' } });
    await ctx.prisma.programmeEntryRule.create({
      data: { programmeId: programme.id, entryModeId: utme.id, startLevel: 100, durationYears: 4 },
    });
    const session = await ctx.prisma.academicSession.create({
      data: {
        label: DEFAULT_FIXTURE_NAMES.entrySessionLabel,
        startYear: 2026,
        startDate: new Date('2026-10-01'),
        isCurrent: true,
      },
    });
    const permanent = await ctx.prisma.staffCategory.findUniqueOrThrow({
      where: { code: 'PERMANENT' },
    });

    const snrLecturer = await ctx.prisma.rank.create({
      data: {
        name: 'SENIOR LECTURER',
        track: RankTrack.ACADEMIC,
        salaryStructure: 'CONUASS',
        gradeLevel: '5',
      },
    });
    await ctx.prisma.rankAlias.create({
      data: {
        rankId: snrLecturer.id,
        alias: 'SNR LECTURER',
        normalizedAlias: 'SNR LECTURER',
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
        name: 'Chief Technologist',
        track: RankTrack.NON_TEACHING,
        salaryStructure: 'CONTISS',
        gradeLevel: '13',
      },
    });

    return { campus, faculty, dept, programme, utme, session, permanent, snrLecturer };
  }

  it('enforces 401/403 and downloads XLSX templates with instructions and dropdowns', async () => {
    await seedImportCatalog();
    const student = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'import-guard@unicross.edu.ng',
    });
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    await request(ctx.server).get('/api/v1/imports/templates/students').expect(401);
    await request(ctx.server)
      .get('/api/v1/imports/templates/students')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .expect(403);
    await request(ctx.server)
      .post('/api/v1/imports/upload-url')
      .set('Authorization', `Bearer ${student.accessToken}`)
      .send({
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: 1000,
      })
      .expect(403);

    // Reject > 10 MB upload URL request
    await request(ctx.server)
      .post('/api/v1/imports/upload-url')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: 11 * 1024 * 1024,
      })
      .expect(400);

    // Download student & staff templates and verify structure with ExcelJS
    const tplRes = await request(ctx.server)
      .get('/api/v1/imports/templates/students')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tplRes.body as ExcelJS.Buffer);
    expect(wb.getWorksheet('Students')).toBeDefined();
    expect(wb.getWorksheet('Instructions')).toBeDefined();
    expect(wb.getWorksheet('Lists')).toBeDefined();
    const headerRow = wb.getWorksheet('Students')!.getRow(1);
    expect(headerRow.getCell(1).value).toBe('matricNumber');
    // Enum dropdown validation applied on sex column (col I)
    expect(wb.getWorksheet('Students')!.getCell('I2').dataValidation?.type).toBe('list');
  });

  it('imports fixture SAMPLE_DATA.xlsx through preview -> commit -> report and honors SKIP & UPDATE idempotency', async () => {
    await seedImportCatalog();
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    const fixturePath = await ensureSampleFixtureOnDisk();
    const fixtureBuf = await fs.promises.readFile(fixturePath);
    const fallbackBuf = await buildSampleStaffWorkbook();
    expect(fixtureBuf.length).toBeGreaterThan(0);

    // Upload URL + store fixture bytes
    const uploadRes = await request(ctx.server)
      .post('/api/v1/imports/upload-url')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: fallbackBuf.length,
        extension: 'xlsx',
      })
      .expect(201);
    const fileKey = (uploadRes.body as { key: string }).key;
    await ctx.storage.putObject(
      fileKey,
      fixtureBuf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );

    const initRes = await request(ctx.server)
      .post('/api/v1/imports')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        fileKey,
        type: ImportType.STAFF,
        duplicatePolicy: DuplicatePolicy.SKIP,
      })
      .expect(201);
    const importJobId = (initRes.body as { id: string }).id;

    const previewSummary = await waitForImportStage(ctx.server, admin.accessToken, importJobId, [
      ImportStage.PREVIEW_READY,
    ]);
    // 5 rows in STAFF sheet (TECHNOOGIST duplicate sheet ignored -> not counted!):
    // 1 READY (CT/001), 3 WARNING (CT/002, CT/003, CT/004), 1 ERROR (CT/BAD/001)
    expect(previewSummary.totalRows).toBe(5);
    expect(previewSummary.readyCount).toBe(1);
    expect(previewSummary.warningCount).toBe(3);
    expect(previewSummary.errorCount).toBe(1);

    // Inspect cleaned rows and error messages
    const warningRowsRes = await request(ctx.server)
      .get(`/api/v1/imports/${importJobId}/rows`)
      .query({ status: ImportRowStatus.WARNING })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const ct002 = (
      warningRowsRes.body as { data: Array<{ normalized: Record<string, unknown> }> }
    ).data.find((r) => r.normalized.computerNumber === 'CT/002');
    expect(ct002).toBeDefined();
    expect(ct002!.normalized.firstName).toBe('ABRAHAM');
    expect(ct002!.normalized.surname).toBe('OKON');
    expect(ct002!.normalized.phone).toBe('+2348064087437');
    expect(ct002!.normalized.dateOfBirth).toBe('1993-07-01');
    expect(ct002!.normalized.qualificationsRaw).toEqual(['Ph.D Parasitology 1999']);

    const errorRowsRes = await request(ctx.server)
      .get(`/api/v1/imports/${importJobId}/rows`)
      .query({ status: ImportRowStatus.ERROR })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const errMsgs = (errorRowsRes.body as { data: Array<{ messages: string[] }> }).data[0].messages;
    expect(errMsgs.some((m) => m.includes('Atlantis Campus'))).toBe(true);
    expect(errMsgs.some((m) => m.includes('Ghost Department'))).toBe(true);

    // Refuses commit when ERROR rows exist unless skipErrors=true
    await request(ctx.server)
      .post(`/api/v1/imports/${importJobId}/commit`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ skipErrors: false })
      .expect(400);

    // Commit with skipErrors=true
    await request(ctx.server)
      .post(`/api/v1/imports/${importJobId}/commit`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ skipErrors: true })
      .expect(200);

    const committed = await waitForImportStage(ctx.server, admin.accessToken, importJobId, [
      ImportStage.DONE,
    ]);
    expect(committed.createdCount).toBe(4);
    expect(committed.updatedCount).toBe(0);
    expect(committed.skippedCount).toBe(0);
    expect(committed.reportFileKey).toContain(`imports/reports/${importJobId}.xlsx`);

    // Verify staff created as APPROVED with verbatim qualification text
    const staffCount = await ctx.prisma.staff.count({ where: { status: RecordStatus.APPROVED } });
    expect(staffCount).toBe(4);
    const ct002Db = await ctx.prisma.staff.findUniqueOrThrow({
      where: { computerNumber: 'CT/002' },
      include: { qualifications: true },
    });
    expect(ct002Db.qualifications.map((q) => q.rawText)).toEqual(['Ph.D Parasitology 1999']);

    // Signed report URL + XLSX verification
    const reportRes = await request(ctx.server)
      .get(`/api/v1/imports/${importJobId}/report`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(decodeURIComponent((reportRes.body as { downloadUrl: string }).downloadUrl)).toContain(
      `imports/reports/${importJobId}.xlsx`,
    );
    const repBuf = await ctx.storage.getObjectBuffer(committed.reportFileKey!);
    const repWb = new ExcelJS.Workbook();
    await repWb.xlsx.load(repBuf as unknown as ExcelJS.Buffer);
    expect(repWb.getWorksheet('Import Report')!.rowCount).toBe(6); // header + 5 rows

    // Re-importing the exact same file with SKIP creates ZERO duplicates
    const secondInit = await request(ctx.server)
      .post('/api/v1/imports')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ fileKey, type: ImportType.STAFF, duplicatePolicy: DuplicatePolicy.SKIP })
      .expect(201);
    const secondId = (secondInit.body as { id: string }).id;
    await waitForImportStage(ctx.server, admin.accessToken, secondId, [ImportStage.PREVIEW_READY]);
    await request(ctx.server)
      .post(`/api/v1/imports/${secondId}/commit`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ skipErrors: true })
      .expect(200);
    const secondDone = await waitForImportStage(ctx.server, admin.accessToken, secondId, [
      ImportStage.DONE,
    ]);
    expect(secondDone.createdCount).toBe(0);
    expect(secondDone.skippedCount).toBe(4);
    expect(await ctx.prisma.staff.count()).toBe(4);

    // Re-importing sparse CSV with UPDATE updates only provided non-empty columns
    const updateCsv = [
      'computerNumber,firstName,surname,phone,staffType,category,campus,faculty,department,rank',
      'CT/002,ABRAHAM,OKON,+2348060009999,ACADEMIC,Permanent,Calabar Campus,Faculty of Physical Sciences,Computer Science,SENIOR LECTURER',
    ].join('\n');
    const csvKey = 'tmp/imports/staff-update.csv';
    await ctx.storage.putObject(csvKey, Buffer.from(updateCsv, 'utf8'), 'text/csv');
    const updInit = await request(ctx.server)
      .post('/api/v1/imports')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ fileKey: csvKey, type: ImportType.STAFF, duplicatePolicy: DuplicatePolicy.UPDATE })
      .expect(201);
    const updId = (updInit.body as { id: string }).id;
    await waitForImportStage(ctx.server, admin.accessToken, updId, [ImportStage.PREVIEW_READY]);
    await request(ctx.server)
      .post(`/api/v1/imports/${updId}/commit`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ skipErrors: true })
      .expect(200);
    const updDone = await waitForImportStage(ctx.server, admin.accessToken, updId, [
      ImportStage.DONE,
    ]);
    expect(updDone.updatedCount).toBe(1);

    const updatedCt002 = await ctx.prisma.staff.findUniqueOrThrow({
      where: { computerNumber: 'CT/002' },
    });
    expect(updatedCt002.phone).toBe('+2348060009999');
    expect(updatedCt002.email).toBe('abraham.okon@unicross.edu.ng'); // preserved non-empty!
  });

  it('validates student rules strictly (never derives department from matricNumber) and writes IMPORT LevelHistory', async () => {
    await seedImportCatalog();
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    const csv = [
      'matricNumber,firstName,lastName,campus,faculty,department,programme,entryMode,entrySession,level',
      // Row 1: valid with level 200
      'UNI/CSC/2026/001,Ada,Okafor,Calabar Campus,Faculty of Physical Sciences,Computer Science,B.Sc. Computer Science,UTME,2026/2027,200',
      // Row 2: unmatched department even though matricNumber says UNI/CSC/...
      'UNI/CSC/2026/002,Bola,Ade,Calabar Campus,Faculty of Physical Sciences,Nonexistent Dept,B.Sc. Computer Science,UTME,2026/2027,100',
      // Row 3: level 600 outside 4-year rule
      'UNI/CSC/2026/003,Chidi,Eze,Calabar Campus,Faculty of Physical Sciences,Computer Science,B.Sc. Computer Science,UTME,2026/2027,600',
    ].join('\n');

    const key = 'tmp/imports/students-rules.csv';
    await ctx.storage.putObject(key, Buffer.from(csv, 'utf8'), 'text/csv');

    const initRes = await request(ctx.server)
      .post('/api/v1/imports')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ fileKey: key, type: ImportType.STUDENTS, duplicatePolicy: DuplicatePolicy.SKIP })
      .expect(201);
    const importJobId = (initRes.body as { id: string }).id;

    const preview = await waitForImportStage(ctx.server, admin.accessToken, importJobId, [
      ImportStage.PREVIEW_READY,
    ]);
    expect(preview.readyCount).toBe(1);
    expect(preview.errorCount).toBe(2);

    const errRows = await request(ctx.server)
      .get(`/api/v1/imports/${importJobId}/rows`)
      .query({ status: ImportRowStatus.ERROR })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const allErrMessages = (errRows.body as { data: Array<{ messages: string[] }> }).data.flatMap(
      (r) => r.messages,
    );
    expect(allErrMessages.some((m) => m.includes('Nonexistent Dept'))).toBe(true);
    expect(allErrMessages.some((m) => m.includes('between 100 and 400'))).toBe(true);

    await request(ctx.server)
      .post(`/api/v1/imports/${importJobId}/commit`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ skipErrors: true })
      .expect(200);
    const done = await waitForImportStage(ctx.server, admin.accessToken, importJobId, [
      ImportStage.DONE,
    ]);
    expect(done.createdCount).toBe(1);

    const st = await ctx.prisma.student.findUniqueOrThrow({
      where: { matricNumber: 'UNI/CSC/2026/001' },
      include: { levelHistories: true },
    });
    expect(st.status).toBe(RecordStatus.APPROVED);
    expect(st.level).toBe(200);
    expect(st.levelHistories).toHaveLength(1);
    expect(st.levelHistories[0].source).toBe(LevelChangeSource.IMPORT);
  });

  it('streams 5,000 rows in chunks, survives simulated worker crash/resume, and keeps memory flat', async () => {
    await seedImportCatalog();
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    const lines = [
      'matricNumber,firstName,lastName,campus,faculty,department,programme,entryMode,entrySession,level',
    ];
    for (let i = 1; i <= 5000; i += 1) {
      lines.push(
        `UNI/BIG/${String(i).padStart(5, '0')},First${i},Last${i},Calabar Campus,Faculty of Physical Sciences,Computer Science,B.Sc. Computer Science,UTME,2026/2027,100`,
      );
    }
    const key = 'tmp/imports/large-5000.csv';
    await ctx.storage.putObject(key, Buffer.from(lines.join('\n'), 'utf8'), 'text/csv');

    // Pause background auto-polling and use manualWorker (autoStart=false) to step chunks deterministically
    const worker = ctx.app.get(JobWorker);
    const jobQueue = ctx.app.get(JobQueue);
    await worker.shutdown();
    const manualWorker = new JobWorker(
      ctx.prisma,
      ctx.app.get(AppConfigService),
      ctx.clock,
      ctx.app.get(JobWakeService),
      [ctx.app.get(ImportJobHandler)],
      false,
    );

    try {
      const startRss = process.memoryUsage().rss;

      const initRes = await request(ctx.server)
        .post('/api/v1/imports')
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ fileKey: key, type: ImportType.STUDENTS, duplicatePolicy: DuplicatePolicy.SKIP })
        .expect(201);
      const { id: importJobId, jobId } = initRes.body as { id: string; jobId: string };

      const importHandler = ctx.app.get(ImportJobHandler);
      const chunkCtx = { shouldStop: () => false, deadlineMs: Date.now() + 30_000 };

      // Step 2 parse chunks directly (250 rows/chunk = 500 rows), then simulate a worker crash mid-job
      let parseJob = await ctx.prisma.job.findUniqueOrThrow({ where: { id: jobId } });
      for (let i = 0; i < 2; i += 1) {
        const res = await importHandler.processChunk(parseJob, chunkCtx);
        expect(res.done).toBe(false);
        parseJob = await ctx.prisma.job.update({
          where: { id: jobId },
          data: {
            status: JobStatus.RUNNING,
            cursor: res.cursor ?? null,
            processedCount: res.processedCount ?? 0,
            totalCount: res.totalCount ?? 0,
            attempts: { increment: 1 },
            lockedAt: new Date(ctx.clock.now().getTime() - 10_000),
          },
        });
      }
      const midJob = await jobQueue.getJob(jobId);
      expect(midJob?.processedCount).toBe(500);

      // Reclaim stale crash lock and resume to completion via manualWorker
      await manualWorker.reclaimStaleLocks();
      while (await manualWorker.processOneJob()) {
        // drain remaining chunks
      }

      const preview = await waitForImportStage(ctx.server, admin.accessToken, importJobId, [
        ImportStage.PREVIEW_READY,
      ]);
      expect(preview.totalRows).toBe(5000);
      expect(preview.readyCount).toBe(5000);

      const commitRes = await request(ctx.server)
        .post(`/api/v1/imports/${importJobId}/commit`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ skipErrors: false })
        .expect(200);
      const commitJobId = (commitRes.body as { jobId: string }).jobId;

      // Step 2 commit batches (200 rows), simulate crash with stale lock, reclaim & finish
      let commitJob = await ctx.prisma.job.findUniqueOrThrow({ where: { id: commitJobId } });
      for (let i = 0; i < 2; i += 1) {
        const res = await importHandler.processChunk(commitJob, chunkCtx);
        expect(res.done).toBe(false);
        commitJob = await ctx.prisma.job.update({
          where: { id: commitJobId },
          data: {
            status: JobStatus.RUNNING,
            cursor: res.cursor ?? null,
            processedCount: res.processedCount ?? 0,
            attempts: { increment: 1 },
            lockedAt: new Date(ctx.clock.now().getTime() - 10_000),
          },
        });
      }
      expect(await ctx.prisma.student.count()).toBe(200);

      await manualWorker.reclaimStaleLocks();
      while (await manualWorker.processOneJob()) {
        // finish remaining commit batches
      }

      const done = await waitForImportStage(ctx.server, admin.accessToken, importJobId, [
        ImportStage.DONE,
      ]);
      expect(done.createdCount).toBe(5000);
      expect(await ctx.prisma.student.count()).toBe(5000);

      const peakDeltaMb = (process.memoryUsage().rss - startRss) / (1024 * 1024);
      expect(peakDeltaMb).toBeLessThan(200);
    } finally {
      await worker.onApplicationBootstrap();
    }
  }, 120000);

  it('rolls back an entire batch atomically when a mid-batch failure occurs', async () => {
    await seedImportCatalog();
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    const csv = [
      'matricNumber,firstName,lastName,campus,faculty,department,programme,entryMode,entrySession,level',
      'UNI/ROLL/001,First,Student,Calabar Campus,Faculty of Physical Sciences,Computer Science,B.Sc. Computer Science,UTME,2026/2027,100',
      'UNI/ROLL/002,Second,Student,Calabar Campus,Faculty of Physical Sciences,Computer Science,B.Sc. Computer Science,UTME,2026/2027,100',
    ].join('\n');
    const key = 'tmp/imports/batch-rollback.csv';
    await ctx.storage.putObject(key, Buffer.from(csv, 'utf8'), 'text/csv');

    const initRes = await request(ctx.server)
      .post('/api/v1/imports')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ fileKey: key, type: ImportType.STUDENTS, duplicatePolicy: DuplicatePolicy.SKIP })
      .expect(201);
    const importJobId = (initRes.body as { id: string }).id;
    await waitForImportStage(ctx.server, admin.accessToken, importJobId, [
      ImportStage.PREVIEW_READY,
    ]);

    // Corrupt row 2's normalized campusId with a non-existent UUID to trigger FK P2003 inside the batch tx
    const row2 = await ctx.prisma.importRow.findFirstOrThrow({
      where: { importJobId, rowNumber: 3 },
    });
    const norm2 = (row2.normalized ?? {}) as Record<string, unknown>;
    await ctx.prisma.importRow.update({
      where: { id: row2.id },
      data: {
        normalized: {
          ...norm2,
          campusId: '99999999-9999-4999-8999-999999999999',
        },
      },
    });

    const commitRes = await request(ctx.server)
      .post(`/api/v1/imports/${importJobId}/commit`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ skipErrors: false })
      .expect(200);
    const commitJobId = (commitRes.body as { jobId: string }).jobId;

    // Wait for job to fail after maxAttempts
    const deadline = Date.now() + 8000;
    let finalJobStatus: JobStatus | undefined;
    while (Date.now() < deadline) {
      const jr = await request(ctx.server)
        .get(`/api/v1/jobs/${commitJobId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      finalJobStatus = (jr.body as { status: JobStatus }).status;
      if (finalJobStatus === JobStatus.FAILED) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(finalJobStatus).toBe(JobStatus.FAILED);

    // Row 1 MUST NOT have been left behind in Student or LevelHistory (zero half-batch saved!)
    expect(await ctx.prisma.student.count()).toBe(0);
    expect(await ctx.prisma.levelHistory.count()).toBe(0);
    const readyRemaining = await ctx.prisma.importRow.count({
      where: { importJobId, status: ImportRowStatus.READY },
    });
    expect(readyRemaining).toBe(2);
  });
});
