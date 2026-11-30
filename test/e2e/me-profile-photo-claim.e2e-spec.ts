import sharp from 'sharp';
import request from 'supertest';
import {
  GuardianRelationship,
  MaritalStatus,
  OrgUnitType,
  RankTrack,
  Sex,
  StaffType,
} from '../../src/generated/prisma/client';
import {
  createTestApp,
  loginAndGetToken,
  registerVerifyAndLogin,
  TestAppContext,
} from './test-app.helper';

async function createValidJpegBuffer(width = 650, height = 800, withExif = false): Promise<Buffer> {
  const base = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 220, g: 220, b: 240 },
    },
  }).jpeg({ quality: 85 });

  if (withExif) {
    return base
      .withExif({
        IFD0: { Make: 'TestCamera', Copyright: 'EXIF_SHOULD_BE_STRIPPED' },
      })
      .toBuffer();
  }
  return base.toBuffer();
}

describe('Me Profile, Submit, Contact, Photo Pipeline & Claim (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp({
      envOverrides: {
        THROTTLE_ID_CHECK_LIMIT: '30',
        THROTTLE_ID_CHECK_TTL_MS: '60000',
      },
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    await ctx.resetDb();
    ctx.clock.setNow(new Date('2026-11-30T10:00:00.000Z'));
  });

  async function seedHierarchy() {
    const campus = await ctx.prisma.campus.create({ data: { name: 'Calabar Campus' } });
    const faculty = await ctx.prisma.orgUnit.create({
      data: { name: 'Science', type: OrgUnitType.FACULTY, campusId: campus.id },
    });
    const otherFaculty = await ctx.prisma.orgUnit.create({
      data: { name: 'Arts', type: OrgUnitType.FACULTY, campusId: campus.id },
    });
    const dept = await ctx.prisma.orgUnit.create({
      data: {
        name: 'Computer Science',
        type: OrgUnitType.DEPARTMENT,
        parentId: faculty.id,
        campusId: campus.id,
      },
    });
    const otherDept = await ctx.prisma.orgUnit.create({
      data: {
        name: 'History',
        type: OrgUnitType.DEPARTMENT,
        parentId: otherFaculty.id,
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

    const pastSession = await ctx.prisma.academicSession.create({
      data: {
        label: '2024/2025',
        startYear: 2024,
        startDate: new Date('2024-10-01'),
        isCurrent: false,
      },
    });
    const currentSession = await ctx.prisma.academicSession.create({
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

    const academicRank = await ctx.prisma.rank.create({
      data: {
        name: 'Senior Lecturer',
        track: RankTrack.ACADEMIC,
        salaryStructure: 'CONUASS',
        gradeLevel: '5',
      },
    });
    const nonTeachingRank = await ctx.prisma.rank.create({
      data: {
        name: 'Administrative Officer',
        track: RankTrack.NON_TEACHING,
        salaryStructure: 'CONTISS',
        gradeLevel: '8',
      },
    });
    const staffCategory = await ctx.prisma.staffCategory.findFirstOrThrow();

    return {
      campus,
      faculty,
      otherFaculty,
      dept,
      otherDept,
      prog,
      utme,
      pastSession,
      currentSession,
      state1: states[0],
      lga1: states[0].lgas[0],
      state2: states[1],
      lga2: states[1].lgas[0],
      academicRank,
      nonTeachingRank,
      staffCategory,
    };
  }

  it('handles student draft save, guardian replacement, submit validation, level rules, and post-approval contact', async () => {
    const refs = await seedHierarchy();
    const s1 = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'student1@unicross.edu.ng',
    });
    const s2 = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'student2@unicross.edu.ng',
    });

    // Partial draft save succeeds & replaces guardians set
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        matricNumber: 'UNI/CSC/2026/010',
        firstName: 'Ada',
        guardians: [
          {
            name: 'Old Guardian',
            phone: '08030000001',
            address: '1 Old St',
            relationship: GuardianRelationship.FATHER,
          },
        ],
      })
      .expect(200);

    const replacedRes = await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        guardians: [
          {
            name: 'New Guardian',
            phone: '08030000002',
            address: '2 New St',
            relationship: GuardianRelationship.MOTHER,
          },
        ],
      })
      .expect(200);
    const replacedBody = replacedRes.body as {
      student: { guardians: Array<{ name: string; phone: string }> };
    };
    expect(replacedBody.student.guardians).toHaveLength(1);
    expect(replacedBody.student.guardians[0].name).toBe('New Guardian');
    expect(replacedBody.student.guardians[0].phone).toBe('+2348030000002');

    // Duplicate matricNumber rejected
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .send({ matricNumber: 'uni/csc/2026/010' })
      .expect(409);

    // Dependent list mismatches rejected on draft
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ facultyId: refs.faculty.id, departmentId: refs.otherDept.id })
      .expect(400);

    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ departmentId: refs.otherDept.id, programmeId: refs.prog.id })
      .expect(400);

    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ stateId: refs.state1.id, lgaId: refs.lga2.id })
      .expect(400);

    // Incomplete submit returns list of missing problems (including bloodGroup and photo)
    const badSubmit = await request(ctx.server)
      .post('/api/v1/me/profile/submit')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(400);
    const badDetails = (badSubmit.body as { details: { problems: string[] } }).details.problems;
    expect(badDetails).toContain('bloodGroup is required');
    expect(badDetails).toContain('photo is required');

    // Fill remaining required fields + valid photo for new student (level omitted -> auto startLevel 100)
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({
        lastName: 'Okafor',
        address: '12 Ekpo Abasi St',
        sex: Sex.FEMALE,
        maritalStatus: MaritalStatus.SINGLE,
        bloodGroup: 'O+',
        campusId: refs.campus.id,
        facultyId: refs.faculty.id,
        departmentId: refs.dept.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.currentSession.id,
        stateId: refs.state1.id,
        lgaId: refs.lga1.id,
      })
      .expect(200);

    // Upload valid photo
    const upRes = await request(ctx.server)
      .post('/api/v1/me/photo/upload-url')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ contentType: 'image/jpeg', sizeBytes: 50000 })
      .expect(200);
    const upKey = (upRes.body as { key: string }).key;
    await ctx.storage.putObject(upKey, await createValidJpegBuffer(650, 800, true), 'image/jpeg');
    await request(ctx.server)
      .post('/api/v1/me/photo/confirm')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ key: upKey })
      .expect(200);

    // Contact update forbidden before approval
    await request(ctx.server)
      .patch('/api/v1/me/contact')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ phone: '08099998888' })
      .expect(409);

    // Submit succeeds and auto-sets startLevel = 100
    const submitRes = await request(ctx.server)
      .post('/api/v1/me/profile/submit')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(200);
    const submitted = (submitRes.body as { student: { status: string; level: number; id: string } })
      .student;
    expect(submitted.status).toBe('PENDING');
    expect(submitted.level).toBe(100);

    // Editing refused when PENDING
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ firstName: 'Blocked' })
      .expect(409);

    // Continuing student must supply valid level inside [100, 400]
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .send({
        matricNumber: 'UNI/CSC/2024/099',
        firstName: 'Emeka',
        lastName: 'Eze',
        address: '88 Marian Rd',
        sex: Sex.MALE,
        maritalStatus: MaritalStatus.SINGLE,
        bloodGroup: 'A+',
        campusId: refs.campus.id,
        programmeId: refs.prog.id,
        entryModeId: refs.utme.id,
        entrySessionId: refs.pastSession.id,
        stateId: refs.state1.id,
        lgaId: refs.lga1.id,
        guardians: [
          {
            name: 'Guardian Two',
            phone: '08030000003',
            address: '9 Road',
            relationship: GuardianRelationship.GUARDIAN,
          },
        ],
      })
      .expect(200);
    const up2 = await request(ctx.server)
      .post('/api/v1/me/photo/upload-url')
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .send({ contentType: 'image/jpeg', sizeBytes: 50000 })
      .expect(200);
    await ctx.storage.putObject(
      (up2.body as { key: string }).key,
      await createValidJpegBuffer(),
      'image/jpeg',
    );
    await request(ctx.server)
      .post('/api/v1/me/photo/confirm')
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .send({ key: (up2.body as { key: string }).key })
      .expect(200);

    await request(ctx.server)
      .post('/api/v1/me/profile/submit')
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .expect(400);

    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .send({ level: 300 })
      .expect(200);
    const s2Sub = await request(ctx.server)
      .post('/api/v1/me/profile/submit')
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .expect(200);
    expect((s2Sub.body as { student: { level: number; extraYears: number } }).student.level).toBe(
      300,
    );

    // Approve s1 -> contact update works after APPROVED, profile edit refused
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );
    await request(ctx.server)
      .post(`/api/v1/students/${submitted.id}/approve`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);

    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ firstName: 'NoEditAfterApprove' })
      .expect(409);

    const contactRes = await request(ctx.server)
      .patch('/api/v1/me/contact')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ phone: '08099998888', address: 'Updated Address 1' })
      .expect(200);
    const contactBody = (contactRes.body as { student: { phone: string; address: string } })
      .student;
    expect(contactBody.phone).toBe('+2348099998888');
    expect(contactBody.address).toBe('Updated Address 1');
  });

  it('validates staff rank track mismatch and date sanity rules', async () => {
    const refs = await seedHierarchy();
    const staffAuth = await registerVerifyAndLogin(ctx, {
      type: 'staff',
      email: 'staff1@unicross.edu.ng',
    });

    // Rank track mismatch rejected
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${staffAuth.accessToken}`)
      .send({
        staffType: StaffType.ACADEMIC,
        rankId: refs.nonTeachingRank.id,
      })
      .expect(400);

    // Under-18 appointment rejected
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${staffAuth.accessToken}`)
      .send({
        dateOfBirth: '2010-01-01',
        firstAppointmentDate: '2025-01-01',
      })
      .expect(400);

    // Confirmation before appointment rejected
    await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${staffAuth.accessToken}`)
      .send({
        dateOfBirth: '1988-01-01',
        firstAppointmentDate: '2020-05-01',
        confirmationDate: '2019-05-01',
      })
      .expect(400);

    // Valid draft saves and defaults salaryStructure/gradeLevel from rank
    const saveRes = await request(ctx.server)
      .put('/api/v1/me/profile')
      .set('Authorization', `Bearer ${staffAuth.accessToken}`)
      .send({
        computerNumber: 'UNI/STF/501',
        firstName: 'Emeka',
        surname: 'Bassey',
        bloodGroup: 'B+',
        sex: Sex.MALE,
        staffType: StaffType.ACADEMIC,
        categoryId: refs.staffCategory.id,
        campusId: refs.campus.id,
        facultyId: refs.faculty.id,
        orgUnitId: refs.dept.id,
        rankId: refs.academicRank.id,
        dateOfBirth: '1988-01-01',
        firstAppointmentDate: '2018-06-01',
        confirmationDate: '2020-06-01',
        presentRankDate: '2023-10-01',
        areaOfSpecialization: 'Databases',
        stateId: refs.state1.id,
        lgaId: refs.lga1.id,
        qualifications: [
          { degree: 'PHD', field: 'Computer Science', institution: 'UNICAL', year: 2018 },
        ],
      })
      .expect(200);
    const staffSaved = (saveRes.body as { staff: { salaryStructure: string; gradeLevel: string } })
      .staff;
    expect(staffSaved.salaryStructure).toBe('CONUASS');
    expect(staffSaved.gradeLevel).toBe('5');
  });

  it('enforces photo type, size, dimensions, EXIF strip, ownership, and admin replace', async () => {
    const s1 = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'photo1@unicross.edu.ng',
    });
    const s2 = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'photo2@unicross.edu.ng',
    });

    await request(ctx.server)
      .post('/api/v1/me/photo/upload-url')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ contentType: 'image/gif', sizeBytes: 1000 })
      .expect(400);

    await request(ctx.server)
      .post('/api/v1/me/photo/upload-url')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ contentType: 'image/jpeg', sizeBytes: 3_000_000 })
      .expect(400);

    // Non-image renamed .jpg rejected
    const up1 = await request(ctx.server)
      .post('/api/v1/me/photo/upload-url')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ contentType: 'image/jpeg', sizeBytes: 5000 })
      .expect(200);
    const k1 = (up1.body as { key: string }).key;
    await ctx.storage.putObject(k1, Buffer.from('not a real image', 'utf8'), 'image/jpeg');
    await request(ctx.server)
      .post('/api/v1/me/photo/confirm')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ key: k1 })
      .expect(400);

    // Small dimensions rejected (< 600x750)
    await ctx.storage.putObject(k1, await createValidJpegBuffer(300, 400), 'image/jpeg');
    await request(ctx.server)
      .post('/api/v1/me/photo/confirm')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ key: k1 })
      .expect(400);

    // s2 cannot confirm s1's key
    await ctx.storage.putObject(k1, await createValidJpegBuffer(650, 800, true), 'image/jpeg');
    await request(ctx.server)
      .post('/api/v1/me/photo/confirm')
      .set('Authorization', `Bearer ${s2.accessToken}`)
      .send({ key: k1 })
      .expect(403);

    // s1 confirms valid EXIF-laden image -> EXIF stripped and temp deleted
    const confirmRes = await request(ctx.server)
      .post('/api/v1/me/photo/confirm')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ key: k1 })
      .expect(200);
    const stableKey = (confirmRes.body as { photoKey: string }).photoKey;
    expect(await ctx.storage.headObject(k1)).toBeNull();
    const storedBuf = await ctx.storage.getObjectBuffer(stableKey);
    const meta = await sharp(storedBuf).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.exif).toBeUndefined();

    // Owner delete works in DRAFT
    await request(ctx.server)
      .delete('/api/v1/me/photo')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .expect(200);
    expect(await ctx.storage.headObject(stableKey)).toBeNull();

    // Admin can replace photo on any status (including APPROVED with existing photo)
    const admin = await loginAndGetToken(
      ctx.app,
      process.env.SEED_ADMIN_EMAIL!,
      process.env.SEED_ADMIN_PASSWORD!,
    );
    const s1Record = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: s1.userId },
      select: { studentId: true },
    });
    await ctx.prisma.student.update({
      where: { id: s1Record.studentId! },
      data: { status: 'APPROVED', photoKey: 'photos/STUDENT/old.jpg' },
    });

    // Owner blocked from changing existing APPROVED photo
    await request(ctx.server)
      .post('/api/v1/me/photo/upload-url')
      .set('Authorization', `Bearer ${s1.accessToken}`)
      .send({ contentType: 'image/jpeg', sizeBytes: 10000 })
      .expect(409);

    const adminUp = await request(ctx.server)
      .post(`/api/v1/students/${s1Record.studentId!}/photo/upload-url`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ contentType: 'image/png', sizeBytes: 50000 })
      .expect(200);
    const adminKey = (adminUp.body as { key: string }).key;
    await ctx.storage.putObject(adminKey, await createValidJpegBuffer(), 'image/jpeg');
    await request(ctx.server)
      .post(`/api/v1/students/${s1Record.studentId!}/photo/confirm`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ key: adminKey })
      .expect(200);
  });

  it('claims an imported APPROVED record via email code and discards empty draft', async () => {
    const imported = await ctx.prisma.student.create({
      data: {
        matricNumber: 'UNI/IMP/2022/042',
        firstName: 'Imported',
        lastName: 'Student',
        email: 'imported.owner@unicross.edu.ng',
        importSource: true,
        status: 'APPROVED',
      },
    });

    const userAuth = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'claimer@unicross.edu.ng',
    });
    const draftUser = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: userAuth.userId },
      select: { studentId: true },
    });
    const oldDraftId = draftUser.studentId!;

    ctx.mail.clearCaptured();

    // Unknown number gives generic response and sends no email
    const unknownRes = await request(ctx.server)
      .post('/api/v1/me/claim')
      .set('Authorization', `Bearer ${userAuth.accessToken}`)
      .send({ idNumber: 'DOES/NOT/EXIST' })
      .expect(200);
    expect(ctx.mail.getCapturedMessages()).toHaveLength(0);

    // Valid imported number sends code to imported record email and matches response shape
    const validRes = await request(ctx.server)
      .post('/api/v1/me/claim')
      .set('Authorization', `Bearer ${userAuth.accessToken}`)
      .send({ idNumber: 'UNI/IMP/2022/042' })
      .expect(200);
    expect(validRes.body).toEqual(unknownRes.body);

    const claimCode = ctx.mail.getLatestCodeFor('imported.owner@unicross.edu.ng', 'CLAIM');
    expect(claimCode).toMatch(/^\d{6}$/);

    // Wrong code rejected
    await request(ctx.server)
      .post('/api/v1/me/claim/verify')
      .set('Authorization', `Bearer ${userAuth.accessToken}`)
      .send({ idNumber: 'UNI/IMP/2022/042', code: '000000' })
      .expect(400);

    // Correct code links imported record, keeps APPROVED status, deletes old draft
    const verifyRes = await request(ctx.server)
      .post('/api/v1/me/claim/verify')
      .set('Authorization', `Bearer ${userAuth.accessToken}`)
      .send({ idNumber: 'UNI/IMP/2022/042', code: claimCode })
      .expect(200);
    const claimed = (verifyRes.body as { student: { id: string; status: string } }).student;
    expect(claimed.id).toBe(imported.id);
    expect(claimed.status).toBe('APPROVED');
    expect(await ctx.prisma.student.findUnique({ where: { id: oldDraftId } })).toBeNull();

    // Claimed APPROVED user with no photo yet can upload photo
    const photoUrlRes = await request(ctx.server)
      .post('/api/v1/me/photo/upload-url')
      .set('Authorization', `Bearer ${userAuth.accessToken}`)
      .send({ contentType: 'image/jpeg', sizeBytes: 50000 })
      .expect(200);
    expect((photoUrlRes.body as { key: string }).key).toContain(imported.id);

    // Another user trying to claim already-claimed record sends no email
    const otherUser = await registerVerifyAndLogin(ctx, {
      type: 'student',
      email: 'second.claimer@unicross.edu.ng',
    });
    ctx.mail.clearCaptured();
    await request(ctx.server)
      .post('/api/v1/me/claim')
      .set('Authorization', `Bearer ${otherUser.accessToken}`)
      .send({ idNumber: 'UNI/IMP/2022/042' })
      .expect(200);
    expect(ctx.mail.getCapturedMessages()).toHaveLength(0);
  });
});
