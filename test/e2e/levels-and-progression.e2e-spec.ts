import request from 'supertest';
import {
  LevelChangeSource,
  OrgUnitType,
  ProgressionTrigger,
  RecordStatus,
  RunStatus,
} from '../../src/generated/prisma/client';
import { ProgressionSchedulerService } from '../../src/jobs/progression-scheduler.service';
import { ProgressionService } from '../../src/progression/progression.service';
import {
  createTestApp,
  loginAndGetToken,
  registerVerifyAndLogin,
  TestAppContext,
} from './test-app.helper';

describe('Manual Levels, Extra Years & Yearly Progression (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp({
      envOverrides: {
        JOB_POLL_INTERVAL_MS: '50',
        JOB_STALE_LOCK_MS: '300',
      },
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    ctx.clock.setNow(new Date('2026-11-30T10:00:00.000Z'));
    await ctx.resetDb();
  });

  async function seedHierarchy() {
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

    const s2021 = await ctx.prisma.academicSession.create({
      data: { label: '2021/2022', startYear: 2021, startDate: new Date('2021-10-01') },
    });
    const s2022 = await ctx.prisma.academicSession.create({
      data: { label: '2022/2023', startYear: 2022, startDate: new Date('2022-10-01') },
    });
    const s2025 = await ctx.prisma.academicSession.create({
      data: { label: '2025/2026', startYear: 2025, startDate: new Date('2025-10-01') },
    });
    const s2026 = await ctx.prisma.academicSession.create({
      data: {
        label: '2026/2027',
        startYear: 2026,
        startDate: new Date('2026-10-01'),
        isCurrent: true,
      },
    });

    return { campus, fac, dept, prog, utme, s2021, s2022, s2025, s2026 };
  }

  it('supports manual level controls, hold-back, bulk preview vs execute, and extraYear/exceedsMax filters', async () => {
    const refs = await seedHierarchy();
    const studentCaller = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'no-level@unicross.edu.ng',
    });
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    const st1 = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/LVL/001',
        firstName: 'Level',
        lastName: 'One',
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.s2025.id,
        level: 100,
        status: RecordStatus.APPROVED,
      },
    });
    const stMax = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/LVL/002',
        firstName: 'Final',
        lastName: 'Extra',
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.s2021.id, // 2026 - 2021 + 1 = 6 years on 4-yr prog => 2 extraYears
        level: 400,
        extraYears: 3, // past default maxExtraYears=2
        status: RecordStatus.APPROVED,
      },
    });

    // 401/403 guards
    await request(ctx.server)
      .patch(`/api/v1/students/${st1.id}/level`)
      .send({ action: 'increment', reason: 'Admin check' })
      .expect(401);
    await request(ctx.server)
      .patch(`/api/v1/students/${st1.id}/level`)
      .set('Authorization', `Bearer ${studentCaller.accessToken}`)
      .send({ action: 'increment', reason: 'Student cannot' })
      .expect(403);

    // Reason required
    await request(ctx.server)
      .patch(`/api/v1/students/${st1.id}/level`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ action: 'increment', reason: 'no' })
      .expect(400);

    // Increment 100 -> 200, then decrement 200 -> 100, then fail decrement below startLevel (100 -> 0)
    await request(ctx.server)
      .patch(`/api/v1/students/${st1.id}/level`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ action: 'increment', reason: 'Manual bump' })
      .expect(200);
    ctx.clock.setNow(new Date(ctx.clock.now().getTime() + 1000));
    await request(ctx.server)
      .patch(`/api/v1/students/${st1.id}/level`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ action: 'decrement', reason: 'Revert bump' })
      .expect(200);
    await request(ctx.server)
      .patch(`/api/v1/students/${st1.id}/level`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ action: 'decrement', reason: 'Too low' })
      .expect(400);

    // Set level 300, reject 500 (above finalLevel=400)
    ctx.clock.setNow(new Date(ctx.clock.now().getTime() + 1000));
    await request(ctx.server)
      .patch(`/api/v1/students/${st1.id}/level`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ action: 'set', level: 300, reason: 'Senate adjustment' })
      .expect(200);
    await request(ctx.server)
      .patch(`/api/v1/students/${st1.id}/level`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ action: 'set', level: 500, reason: 'Too high' })
      .expect(400);

    // Hold back toggle
    const hbOn = await request(ctx.server)
      .post(`/api/v1/students/${st1.id}/hold-back`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect((hbOn.body as { holdBack: boolean }).holdBack).toBe(true);
    const hbOff = await request(ctx.server)
      .delete(`/api/v1/students/${st1.id}/hold-back`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect((hbOff.body as { holdBack: boolean }).holdBack).toBe(false);

    // Level history
    const histRes = await request(ctx.server)
      .get(`/api/v1/students/${st1.id}/level-history`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const hist = (histRes.body as { data: Array<{ source: string; toLevel: number }> }).data;
    expect(hist).toHaveLength(3);
    expect(hist[0].source).toBe(LevelChangeSource.MANUAL);
    expect(hist[0].toLevel).toBe(300);

    // Bulk preview vs execute: st1 (300 -> 400 eligible), stMax (400 skipped AT_FINAL_LEVEL)
    const previewRes = await request(ctx.server)
      .post('/api/v1/students/level/bulk-increment')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        ids: [st1.id, stMax.id],
        action: 'increment',
        reason: 'Cohort step',
        preview: true,
      })
      .expect(200);
    expect((previewRes.body as { eligibleCount: number; skippedCount: number }).eligibleCount).toBe(
      1,
    );
    expect((previewRes.body as { skippedCount: number }).skippedCount).toBe(1);

    const execRes = await request(ctx.server)
      .post('/api/v1/students/level/bulk-increment')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        ids: [st1.id, stMax.id],
        action: 'increment',
        reason: 'Cohort step execute',
        preview: false,
      })
      .expect(200);
    const jobId = (execRes.body as { jobId: string }).jobId;

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const jr = await request(ctx.server)
        .get(`/api/v1/jobs/${jobId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      if ((jr.body as { status: string }).status === 'DONE') break;
      await new Promise((r) => setTimeout(r, 40));
    }

    const st1After = await ctx.prisma.student.findUniqueOrThrow({ where: { id: st1.id } });
    expect(st1After.level).toBe(400);

    // exceedsMax=true returns stMax, never withdrawn
    const exceedsRes = await request(ctx.server)
      .get('/api/v1/students')
      .query({ exceedsMax: 'true' })
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect((exceedsRes.body as { data: Array<{ id: string; status: string }> }).data).toEqual([
      expect.objectContaining({ id: stMax.id, status: 'APPROVED' }),
    ]);
  });

  it('runs progression with injectable clock across >1000 students, handles skip/holdBack/resume, and enforces undo rules', async () => {
    const refs = await seedHierarchy();
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );
    const scheduler = ctx.app.get(ProgressionSchedulerService);
    const progression = ctx.app.get(ProgressionService);

    // Seed 1050 normal APPROVED students (tests > 1000 chunk boundary) + special edge-case students
    const batchData = [];
    for (let i = 1; i <= 1050; i += 1) {
      batchData.push({
        matricNumber: `UNI/CHK/${String(i).padStart(4, '0')}`,
        firstName: `Stu${i}`,
        lastName: 'Chunk',
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.s2025.id,
        level: 100,
        status: RecordStatus.APPROVED,
      });
    }
    await ctx.prisma.student.createMany({ data: batchData });

    const heldBackStu = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/EDG/HELD',
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.s2025.id,
        level: 200,
        holdBack: true,
        status: RecordStatus.APPROVED,
      },
    });
    const finalLevelOverdue = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/EDG/FIN',
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.s2021.id, // 2026 - 2021 + 1 = 6 -> 2 extraYears
        level: 400,
        extraYears: 0,
        status: RecordStatus.APPROVED,
      },
    });
    const noRuleStu = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/EDG/NORULE',
        campusId: refs.campus.id,
        level: 100,
        status: RecordStatus.APPROVED,
      },
    });
    const draftStu = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/EDG/DRAFT',
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.s2025.id,
        level: 100,
        status: RecordStatus.DRAFT,
      },
    });

    // 1. Before session startDate (2026-09-15 < 2026-10-01): scheduler does not run
    ctx.clock.setNow(new Date('2026-09-15T10:00:00.000Z'));
    const earlyCheck = await scheduler.triggerNightlyProgression();
    expect(earlyCheck).toMatchObject({ ran: false, reason: 'start_date_not_reached' });

    // Preview shows exact projections
    const previewRes = await request(ctx.server)
      .post('/api/v1/progression/preview')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const pBody = previewRes.body as {
      promotedCount: number;
      skippedCount: number;
      skipReasons: Record<string, number>;
    };
    expect(pBody.promotedCount).toBe(1050);
    expect(pBody.skippedCount).toBe(4);
    expect(pBody.skipReasons).toEqual({
      HELD_BACK: 1,
      FINAL_LEVEL: 1,
      NO_RULE: 1,
      NOT_ACTIVE: 1,
    });

    // 2. Arrive at session startDate (2026-10-01), simulate interruption after 1 chunk (1000 rows), then resume!
    ctx.clock.setNow(new Date('2026-10-01T02:00:00.000Z'));
    await progression.runCurrentSession({
      trigger: ProgressionTrigger.SCHEDULE,
      fromScheduler: true,
      maxChunks: 1,
    });
    const midRun = await ctx.prisma.progressionRun.findUniqueOrThrow({
      where: { sessionId: refs.s2026.id },
    });
    expect(midRun.status).toBe(RunStatus.RUNNING);

    // Concurrent scheduler triggers resume once and guarantee single COMPLETED run
    await Promise.all([
      scheduler.handleNightlyCron(),
      scheduler.handleHourlyCatchUp(),
      scheduler.triggerNightlyProgression(),
    ]);

    const completedRun = await ctx.prisma.progressionRun.findUniqueOrThrow({
      where: { sessionId: refs.s2026.id },
    });
    expect(completedRun.status).toBe(RunStatus.COMPLETED);
    expect(completedRun.promotedCount).toBe(1050);
    expect(completedRun.skippedCount).toBe(4);

    // Verify all 1050 promoted to 200, heldBack reset, finalLevel stayed 400 with extraYears=2, others untouched
    expect(await ctx.prisma.student.count({ where: { level: 200 } })).toBe(1051); // 1050 + heldBackStu (remained 200!)
    const heldAfter = await ctx.prisma.student.findUniqueOrThrow({ where: { id: heldBackStu.id } });
    expect(heldAfter.holdBack).toBe(false);
    expect(heldAfter.level).toBe(200);

    const finAfter = await ctx.prisma.student.findUniqueOrThrow({
      where: { id: finalLevelOverdue.id },
    });
    expect(finAfter.level).toBe(400);
    expect(finAfter.extraYears).toBe(2);

    const noRuleAfter = await ctx.prisma.student.findUniqueOrThrow({ where: { id: noRuleStu.id } });
    expect(noRuleAfter.level).toBe(100);
    const draftAfter = await ctx.prisma.student.findUniqueOrThrow({ where: { id: draftStu.id } });
    expect(draftAfter.level).toBe(100);

    // Adjust one promoted student manually so their latest LevelHistory is MANUAL (must NOT revert on undo!)
    ctx.clock.setNow(new Date(ctx.clock.now().getTime() + 1000));
    const manualStu = await ctx.prisma.student.findUniqueOrThrow({
      where: { matricNumber: 'UNI/CHK/0001' },
    });
    await request(ctx.server)
      .patch(`/api/v1/students/${manualStu.id}/level`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ action: 'increment', reason: 'Post-progression override' })
      .expect(200);

    // Undo fails once past undoWindowDays (7 days)
    ctx.clock.setNow(new Date('2026-10-10T10:00:00.000Z'));
    await request(ctx.server)
      .post(`/api/v1/progression/runs/${completedRun.id}/undo`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(400);

    // Undo succeeds within window (2026-10-03) and reverts 1049 (skipping manualStu!)
    ctx.clock.setNow(new Date('2026-10-03T10:00:00.000Z'));
    const undoRes = await request(ctx.server)
      .post(`/api/v1/progression/runs/${completedRun.id}/undo`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(
      (undoRes.body as { revertedCount: number; skippedNotLatestCount: number }).revertedCount,
    ).toBe(1049);
    expect((undoRes.body as { skippedNotLatestCount: number }).skippedNotLatestCount).toBe(1);

    const manualAfterUndo = await ctx.prisma.student.findUniqueOrThrow({
      where: { id: manualStu.id },
    });
    expect(manualAfterUndo.level).toBe(300); // untouched!

    const runsList = await request(ctx.server)
      .get('/api/v1/progression/runs')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect((runsList.body as { data: Array<{ status: string }> }).data[0].status).toBe('UNDONE');

    // Second run attempt in the same session returns 409 Conflict
    await request(ctx.server)
      .post('/api/v1/progression/runs')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(409);

    // Switching current session to 2027/2028 lets manual POST /progression/runs execute immediately
    await ctx.prisma.academicSession.update({
      where: { id: refs.s2026.id },
      data: { isCurrent: false },
    });
    const s2027 = await ctx.prisma.academicSession.create({
      data: {
        label: '2027/2028',
        startYear: 2027,
        startDate: new Date('2027-10-01'),
        isCurrent: true,
      },
    });
    const manualRunRes = await request(ctx.server)
      .post('/api/v1/progression/runs')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(manualRunRes.body as { sessionId: string; status: string }).toMatchObject({
      sessionId: s2027.id,
      status: 'COMPLETED',
    });

    // Audit rows recorded for manual level & progression runs
    const progAudits = await ctx.prisma.auditLog.count({
      where: { entity: 'ProgressionRun' },
    });
    expect(progAudits).toBeGreaterThanOrEqual(2);
  });
});
