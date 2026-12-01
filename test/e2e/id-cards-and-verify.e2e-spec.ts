import { randomUUID } from 'crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import request from 'supertest';
import {
  BloodGroup,
  CardStatus,
  HolderType,
  OrgUnitType,
  RankTrack,
  RecordStatus,
  Sex,
  StaffType,
} from '../../src/generated/prisma/client';
import { CardIssuingService } from '../../src/id-cards/card-issuing.service';
import { RECORD_APPROVED_EVENT } from '../../src/records/admin-records.service';
import {
  createTestApp,
  loginAndGetToken,
  registerVerifyAndLogin,
  TestAppContext,
} from './test-app.helper';

describe('ID Cards, Printing, Revoke/Reissue & Public Verify (e2e)', () => {
  let ctx: TestAppContext;
  let jpegBuf: Buffer;

  beforeAll(async () => {
    jpegBuf = await sharp({
      create: { width: 640, height: 800, channels: 3, background: { r: 25, g: 70, b: 130 } },
    })
      .jpeg()
      .toBuffer();

    ctx = await createTestApp({
      envOverrides: {
        JOB_POLL_INTERVAL_MS: '50',
        JOB_STALE_LOCK_MS: '5000',
        THROTTLE_VERIFY_LIMIT: '100',
      },
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    ctx.clock.setNow(new Date('2026-12-01T10:00:00.000Z'));
    await ctx.resetDb();
  });

  async function seedRefs() {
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
    const s2023 = await ctx.prisma.academicSession.create({
      data: {
        label: '2023/2024',
        startYear: 2023,
        startDate: new Date('2023-10-01'),
        isCurrent: true,
      },
    });
    const rank = await ctx.prisma.rank.create({
      data: {
        name: 'Senior Lecturer',
        track: RankTrack.ACADEMIC,
        salaryStructure: 'CONUASS',
        gradeLevel: '5',
      },
    });
    const permanent = await ctx.prisma.staffCategory.findUniqueOrThrow({
      where: { code: 'PERMANENT' },
    });
    return { campus, fac, dept, prog, utme, s2023, rank, permanent };
  }

  it('creates cards on approval, handles 50 parallel approvals safely, and backfills missing cards', async () => {
    const refs = await seedRefs();
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    // 1. Single student + staff approval creates UCS-000001 and UCT-000001 with expiryYear rules
    const stPending = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/CSC/2023/001',
        firstName: 'Adaeze',
        lastName: 'Okafor',
        email: 'adaeze@unicross.edu.ng',
        phone: '+2348031112222',
        bloodGroup: BloodGroup.O_POS,
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.s2023.id, // 2023 + 4 = 2027
        level: 300,
        status: RecordStatus.PENDING,
        submittedAt: new Date(),
      },
    });
    await request(ctx.server)
      .post(`/api/v1/students/${stPending.id}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    const stCard = await ctx.prisma.idCard.findFirstOrThrow({ where: { studentId: stPending.id } });
    expect(stCard.cardNumber).toBe('UCS-000001');
    expect(stCard.token).toHaveLength(21);
    expect(stCard.expiryYear).toBe(2027);
    expect(stCard.status).toBe(CardStatus.ACTIVE);

    const staffPending = await ctx.prisma.staff.create({
      data: {
        computerNumber: 'CT/100',
        firstName: 'Abraham',
        surname: 'Okon',
        email: 'abraham@unicross.edu.ng',
        phone: '+2348064087437',
        bloodGroup: BloodGroup.A_POS,
        staffType: StaffType.ACADEMIC,
        categoryId: refs.permanent.id,
        campusId: refs.campus.id,
        orgUnitId: refs.dept.id,
        rankId: refs.rank.id,
        status: RecordStatus.PENDING,
        submittedAt: new Date(),
      },
    });
    await request(ctx.server)
      .post(`/api/v1/staff/${staffPending.id}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    const staffCard = await ctx.prisma.idCard.findFirstOrThrow({
      where: { staffId: staffPending.id },
    });
    expect(staffCard.cardNumber).toBe('UCT-000001');
    expect(staffCard.expiryYear).toBeNull();

    // 2. 50 parallel approvals -> unique sequential UCS-000002..UCS-000051
    const adminUser = await ctx.prisma.user.findUniqueOrThrow({
      where: { email: process.env.SEED_ADMIN_EMAIL! },
    });
    const emitter = ctx.app.get(EventEmitter2);
    const fiftyIds: string[] = [];
    for (let i = 1; i <= 50; i += 1) {
      const s = await ctx.prisma.student.create({
        data: {
          matricNumber: `UNI/PAR/${i}`,
          firstName: `Stu${i}`,
          lastName: 'Parallel',
          campusId: refs.campus.id,
          programmeId: refs.prog.id,
          entryModeId: refs.utme.id,
          entrySessionId: refs.s2023.id,
          status: RecordStatus.APPROVED,
        },
      });
      fiftyIds.push(s.id);
    }

    await Promise.all(
      fiftyIds.map((id) =>
        emitter.emitAsync(RECORD_APPROVED_EVENT, {
          holderType: HolderType.STUDENT,
          recordId: id,
          approvedById: adminUser.id,
        }),
      ),
    );

    const fiftyCards = await ctx.prisma.idCard.findMany({
      where: { studentId: { in: fiftyIds } },
    });
    expect(fiftyCards).toHaveLength(50);
    const numbers = new Set(fiftyCards.map((c) => c.cardNumber));
    expect(numbers.size).toBe(50);
    expect(numbers.has('UCS-000051')).toBe(true);

    // 3. Backfill creates cards ONLY for APPROVED records with no cards at all
    const missingApproved = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/BF/001',
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.s2023.id,
        status: RecordStatus.APPROVED,
      },
    });
    // Revoke stCard -> backfill must NOT issue a second card for a revoked student
    await ctx.prisma.idCard.update({
      where: { id: stCard.id },
      data: { status: CardStatus.REVOKED },
    });

    const issuing = ctx.app.get(CardIssuingService);
    const bf = await issuing.backfillMissingCards();
    expect(bf.totalIssued).toBe(1);
    const bfCard = await ctx.prisma.idCard.findFirstOrThrow({
      where: { studentId: missingApproved.id },
    });
    expect(bfCard.cardNumber).toBe('UCS-000052');
    expect(await ctx.prisma.idCard.count({ where: { studentId: stPending.id } })).toBe(1);
  });

  it('enforces virtual card rules, role guards, single/batch 200-card printing, revoke/reissue, deactivation, and strict verify responses', async () => {
    const refs = await seedRefs();
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );

    const studentUser = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'cardholder@unicross.edu.ng',
    });
    const studentUserRow = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: studentUser.userId },
    });
    const studentId = studentUserRow.studentId!;

    // Unapproved DRAFT user cannot view virtual card (403)
    await request(ctx.server)
      .get('/api/v1/me/id-card')
      .set('Authorization', `Bearer ${studentUser.accessToken}`)
      .expect(403);

    // Approve student with photo uploaded
    const photoKey = `photos/STUDENT/${studentId}/photo.jpg`;
    await ctx.storage.putObject(photoKey, jpegBuf, 'image/jpeg');
    await ctx.prisma.student.update({
      where: { id: studentId },
      data: {
        matricNumber: 'UNI/VRT/2023/001',
        firstName: 'Ada',
        lastName: 'Okafor',
        phone: '+2348031112222',
        address: '12 Campus Road',
        sex: Sex.FEMALE,
        bloodGroup: BloodGroup.O_POS,
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.s2023.id,
        level: 300,
        photoKey,
        status: RecordStatus.PENDING,
      },
    });
    await request(ctx.server)
      .post(`/api/v1/students/${studentId}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    // Virtual card contains QR SVG & photoUrl, NO pdf/download links
    const virtualRes = await request(ctx.server)
      .get('/api/v1/me/id-card')
      .set('Authorization', `Bearer ${studentUser.accessToken}`)
      .expect(200);
    const vBody = virtualRes.body as Record<string, unknown>;
    expect(vBody.cardNumber).toBe('UCS-000001');
    expect(vBody.expiryYear).toBe(2027);
    expect(String(vBody.qrSvg)).toContain('<svg');
    expect(vBody).not.toHaveProperty('pdfUrl');
    expect(vBody).not.toHaveProperty('downloadUrl');
    expect(vBody).not.toHaveProperty('fileKey');

    const card = await ctx.prisma.idCard.findFirstOrThrow({
      where: { studentId },
    });

    // Student cannot access admin ID card routes (403)
    await request(ctx.server)
      .get('/api/v1/id-cards')
      .set('Authorization', `Bearer ${studentUser.accessToken}`)
      .expect(403);
    await request(ctx.server)
      .get(`/api/v1/id-cards/${card.id}/pdf`)
      .set('Authorization', `Bearer ${studentUser.accessToken}`)
      .expect(403);
    await request(ctx.server)
      .post('/api/v1/id-cards/print')
      .set('Authorization', `Bearer ${studentUser.accessToken}`)
      .send({ ids: [card.id] })
      .expect(403);

    // Public verify: VALID allowlist check + no-store header + zero leaked fields
    const verifyValid = await request(ctx.server).get(`/api/v1/verify/${card.token}`).expect(200);
    expect(verifyValid.headers['cache-control']).toContain('no-store');
    expect(Object.keys(verifyValid.body as object).sort()).toEqual([
      'campus',
      'expiryYear',
      'holderType',
      'idNumber',
      'name',
      'photoUrl',
      'programmeOrDepartment',
      'status',
    ]);
    expect((verifyValid.body as { status: string }).status).toBe('VALID');

    // Expiry check on 2028-01-01 using FakeClockService
    ctx.clock.setNow(new Date('2028-01-01T00:00:00.000Z'));
    const verifyExpired = await request(ctx.server).get(`/api/v1/verify/${card.token}`).expect(200);
    expect(verifyExpired.body).toEqual({ status: 'EXPIRED' });

    ctx.clock.setNow(new Date('2026-12-01T10:00:00.000Z'));

    // Unknown token -> NOT_FOUND
    const verifyMissing = await request(ctx.server)
      .get('/api/v1/verify/nonexistent-token-12345')
      .expect(200);
    expect(verifyMissing.body).toEqual({ status: 'NOT_FOUND' });

    // Record deactivation flips VALID -> REVOKED; reactivation flips back -> VALID
    await request(ctx.server)
      .patch(`/api/v1/students/${studentId}/status`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ status: 'INACTIVE', reason: 'Suspended' })
      .expect(200);
    const verifyDeactivated = await request(ctx.server)
      .get(`/api/v1/verify/${card.token}`)
      .expect(200);
    expect(verifyDeactivated.body).toEqual({ status: 'REVOKED' });

    await request(ctx.server)
      .patch(`/api/v1/students/${studentId}/status`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ status: 'APPROVED', reason: 'Cleared' })
      .expect(200);
    const verifyReactivated = await request(ctx.server)
      .get(`/api/v1/verify/${card.token}`)
      .expect(200);
    expect((verifyReactivated.body as { status: string }).status).toBe('VALID');

    // Single print -> signed link + IdCardPrint log row
    const singlePdfRes = await request(ctx.server)
      .get(`/api/v1/id-cards/${card.id}/pdf`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(
      decodeURIComponent((singlePdfRes.body as { downloadUrl: string }).downloadUrl),
    ).toContain(`cards/single/${card.id}`);
    expect(await ctx.prisma.idCardPrint.count({ where: { cardId: card.id } })).toBe(1);

    // Reissue -> old card REPLACED & returns REVOKED; new card ACTIVE & returns VALID
    const reissueRes = await request(ctx.server)
      .post(`/api/v1/id-cards/${card.id}/reissue`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ reason: 'Damaged card' })
      .expect(200);
    const newCard = reissueRes.body as { id: string; cardNumber: string; token: string };
    expect(newCard.cardNumber).toBe('UCS-000002');
    expect(newCard.token).not.toBe(card.token);

    const oldAfterReissue = await ctx.prisma.idCard.findUniqueOrThrow({ where: { id: card.id } });
    expect(oldAfterReissue.status).toBe(CardStatus.REPLACED);

    const verifyOldReplaced = await request(ctx.server)
      .get(`/api/v1/verify/${card.token}`)
      .expect(200);
    expect(verifyOldReplaced.body).toEqual({ status: 'REVOKED' });

    const verifyNewToken = await request(ctx.server)
      .get(`/api/v1/verify/${newCard.token}`)
      .expect(200);
    expect((verifyNewToken.body as { status: string }).status).toBe('VALID');

    // Revoke active card -> REVOKED
    await request(ctx.server)
      .post(`/api/v1/id-cards/${newCard.id}/revoke`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ reason: 'Lost card' })
      .expect(200);
    const verifyRevoked = await request(ctx.server)
      .get(`/api/v1/verify/${newCard.token}`)
      .expect(200);
    expect(verifyRevoked.body).toEqual({ status: 'REVOKED' });

    // Seed 199 APPROVED students with photos + 1 without photo -> single print no-photo fails 409;
    // 200-card batch runs through worker across 8 chunks, skips 1, logs 199 prints, merges 398 pages cleanly!
    const sharedPhotoKey = 'photos/STUDENT/shared/batch-photo.jpg';
    await ctx.storage.putObject(sharedPhotoKey, jpegBuf, 'image/jpeg');

    const batchStudents = Array.from({ length: 200 }, (_, idx) => {
      const i = idx + 1;
      return {
        id: randomUUID(),
        matricNumber: `UNI/BAT/${String(i).padStart(3, '0')}`,
        firstName: `Batch${i}`,
        lastName: 'Student',
        phone: '+2348030000000',
        bloodGroup: BloodGroup.B_POS,
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.s2023.id,
        photoKey: i < 200 ? sharedPhotoKey : null,
        status: RecordStatus.APPROVED,
      };
    });
    await ctx.prisma.student.createMany({ data: batchStudents });

    const batchCardRows = batchStudents.map((stu, idx) => {
      const i = idx + 1;
      return {
        id: randomUUID(),
        holderType: HolderType.STUDENT,
        studentId: stu.id,
        cardNumber: `UCS-${String(1000 + i).padStart(6, '0')}`,
        token: `batchToken${String(i).padStart(11, '0')}`,
        status: CardStatus.ACTIVE,
        expiryYear: 2027,
      };
    });
    await ctx.prisma.idCard.createMany({ data: batchCardRows });
    const batchIds = batchCardRows.map((c) => c.id);

    // No-photo card single print returns 409
    await request(ctx.server)
      .get(`/api/v1/id-cards/${batchIds[199]}/pdf`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(409);

    // Reject > 500 IDs on batch print
    const tooMany = Array.from({ length: 501 }, () => batchIds[0]);
    await request(ctx.server)
      .post('/api/v1/id-cards/print')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ ids: tooMany })
      .expect(400);

    const startRss = process.memoryUsage().rss;
    const batchStart = await request(ctx.server)
      .post('/api/v1/id-cards/print')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ ids: batchIds })
      .expect(200);
    const batchId = (batchStart.body as { id: string }).id;
    const batchJobId = (batchStart.body as { jobId: string }).jobId;

    const deadline = Date.now() + 150000;
    let batchState: {
      status: string;
      processedCount: number;
      skipped: Array<{ cardId: string; reason: string }>;
      fileKey: string | null;
    } | null = null;
    while (Date.now() < deadline) {
      const br = await request(ctx.server)
        .get(`/api/v1/id-cards/batches/${batchId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      batchState = br.body as {
        status: string;
        processedCount: number;
        skipped: Array<{ cardId: string; reason: string }>;
        fileKey: string | null;
      };
      if (batchState.status === 'DONE' || batchState.status === 'FAILED') break;
      const jr = await request(ctx.server)
        .get(`/api/v1/jobs/${batchJobId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      const jBody = jr.body as {
        status: string;
        processedCount: number;
        totalCount: number;
        error: string | null;
      };
      if (jBody.status === 'FAILED') {
        throw new Error(`Batch job ${batchJobId} failed: ${jBody.error ?? 'unknown error'}`);
      }
      await new Promise((r) => setTimeout(r, 60));
    }

    if (batchState?.status !== 'DONE') {
      const jrEnd = await request(ctx.server)
        .get(`/api/v1/jobs/${batchJobId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      throw new Error(
        `Batch timeout: batch=${JSON.stringify(batchState)}, job=${JSON.stringify(jrEnd.body)}`,
      );
    }

    expect(batchState?.status).toBe('DONE');
    expect(batchState?.processedCount).toBe(200);
    expect(batchState?.skipped).toHaveLength(1);
    expect(batchState?.skipped[0].cardId).toBe(batchIds[199]);

    const dlRes = await request(ctx.server)
      .get(`/api/v1/id-cards/batches/${batchId}/download`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(decodeURIComponent((dlRes.body as { downloadUrl: string }).downloadUrl)).toContain(
      `cards/batches/${batchId}.pdf`,
    );

    if (!batchState?.fileKey) {
      throw new Error('Expected batchState.fileKey to be populated');
    }
    const batchPdfBuf = await ctx.storage.getObjectBuffer(batchState.fileKey);
    const mergedDoc = await PDFDocument.load(batchPdfBuf);
    expect(mergedDoc.getPageCount()).toBe(398); // 199 cards x 2 pages
    expect(await ctx.prisma.idCardPrint.count({ where: { batchId } })).toBe(199);

    const rssDeltaMb = (process.memoryUsage().rss - startRss) / (1024 * 1024);
    expect(rssDeltaMb).toBeLessThan(200);

    // Staff virtual card & role guard checks
    const staffUser = await registerVerifyAndLogin(ctx, {
      type: 'staff',
      email: 'staffcard@unicross.edu.ng',
    });
    const staffUserRow = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: staffUser.userId },
    });
    const staffId = staffUserRow.staffId!;
    await ctx.prisma.staff.update({
      where: { id: staffId },
      data: {
        computerNumber: 'CT/VRT/009',
        firstName: 'Ekaette',
        surname: 'Bassey',
        phone: '+2348039990000',
        sex: Sex.FEMALE,
        bloodGroup: BloodGroup.A_POS,
        campus: { connect: { id: refs.campus.id } },
        orgUnit: { connect: { id: refs.dept.id } },
        staffType: StaffType.ACADEMIC,
        rank: { connect: { id: refs.rank.id } },
        category: { connect: { id: refs.permanent.id } },
        status: RecordStatus.PENDING,
      },
    });
    await request(ctx.server)
      .post(`/api/v1/staff/${staffId}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    const staffVirtualRes = await request(ctx.server)
      .get('/api/v1/me/id-card')
      .set('Authorization', `Bearer ${staffUser.accessToken}`)
      .expect(200);
    const svBody = staffVirtualRes.body as Record<string, unknown>;
    expect(svBody.holderType).toBe('STAFF');
    expect(svBody.expiryYear).toBeNull();
    expect(svBody.department).toBe('Computer Science');
    expect(svBody.programme).toBeNull();

    await request(ctx.server)
      .get('/api/v1/id-cards')
      .set('Authorization', `Bearer ${staffUser.accessToken}`)
      .expect(403);

    // Admin list & filters
    const filteredList = await request(ctx.server)
      .get(`/api/v1/id-cards?holderType=STAFF&campusId=${refs.campus.id}&status=ACTIVE&q=Ekaette`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect((filteredList.body as { meta: { total: number } }).meta.total).toBe(1);

    // Audit rows recorded for revoke & reissue
    expect(await ctx.prisma.auditLog.count({ where: { entity: 'IdCard' } })).toBeGreaterThanOrEqual(
      2,
    );
  }, 180000);

  describe('verify rate limit', () => {
    let rateCtx: TestAppContext;

    beforeAll(async () => {
      rateCtx = await createTestApp({
        envOverrides: {
          THROTTLE_VERIFY_LIMIT: '3',
          THROTTLE_VERIFY_TTL_MS: '60000',
        },
      });
    });

    afterAll(async () => {
      await rateCtx.close();
    });

    it('returns 429 after exceeding THROTTLE_VERIFY_LIMIT', async () => {
      for (let i = 0; i < 3; i += 1) {
        await request(rateCtx.server).get('/api/v1/verify/random-rate-test').expect(200);
      }
      await request(rateCtx.server).get('/api/v1/verify/random-rate-test').expect(429);
    });
  });
});
