import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { runSeed } from '../prisma/seed';
import {
  BloodGroup,
  CardStatus,
  HolderType,
  OrgUnitType,
  PrismaClient,
  RankTrack,
  RecordStatus,
  Role,
  Sex,
  StaffType,
} from '../src/generated/prisma/client';

const STUDENT_TARGET = 50_000;
const STAFF_TARGET = 5_000;
const CHUNK_SIZE = 2_500;

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run dev scale seed in NODE_ENV=production');
  }

  const dbUrl = process.env.DATABASE_URL ?? '';
  const isLocal = dbUrl.includes('localhost') || dbUrl.includes('127.0.0.1');
  if (!isLocal && process.env.ALLOW_REMOTE_SCALE_SEED !== 'true') {
    throw new Error(
      'Refusing to seed 55,000 scale rows into a non-local database unless ALLOW_REMOTE_SCALE_SEED=true is set',
    );
  }

  const t0 = Date.now();
  const pool = new Pool({ connectionString: dbUrl, max: 5 });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    await runSeed(prisma);

    // Ensure reference catalog exists
    const campusNames = ['Calabar Campus', 'Obubra Campus', 'Ogoja Campus'];
    const campuses = [];
    for (const name of campusNames) {
      let c = await prisma.campus.findFirst({ where: { name } });
      if (!c) {
        c = await prisma.campus.create({ data: { name } });
      }
      campuses.push(c);
    }

    const faculties = [];
    const departments = [];
    const programmes = [];
    const facultyDefs = [
      {
        name: 'Faculty of Physical Sciences',
        dept: 'Computer Science',
        prog: 'B.Sc. Computer Science',
      },
      { name: 'Faculty of Biological Sciences', dept: 'Microbiology', prog: 'B.Sc. Microbiology' },
      {
        name: 'Faculty of Engineering',
        dept: 'Civil Engineering',
        prog: 'B.Eng. Civil Engineering',
      },
      { name: 'Faculty of Agriculture', dept: 'Agronomy', prog: 'B.Agric Agronomy' },
    ];

    const utme = await prisma.entryMode.findUniqueOrThrow({ where: { code: 'UTME' } });
    const staffCat = await prisma.staffCategory.findUniqueOrThrow({ where: { code: 'PERMANENT' } });

    for (let i = 0; i < facultyDefs.length; i += 1) {
      const def = facultyDefs[i];
      const campus = campuses[i % campuses.length];
      let fac = await prisma.orgUnit.findFirst({
        where: { name: def.name, type: OrgUnitType.FACULTY },
      });
      if (!fac) {
        fac = await prisma.orgUnit.create({
          data: { name: def.name, type: OrgUnitType.FACULTY, campusId: campus.id },
        });
      }
      faculties.push(fac);

      let dept = await prisma.orgUnit.findFirst({
        where: { name: def.dept, parentId: fac.id },
      });
      if (!dept) {
        dept = await prisma.orgUnit.create({
          data: {
            name: def.dept,
            type: OrgUnitType.DEPARTMENT,
            parentId: fac.id,
            campusId: campus.id,
          },
        });
      }
      departments.push(dept);

      let prog = await prisma.programme.findFirst({
        where: { name: def.prog, departmentId: dept.id },
      });
      if (!prog) {
        prog = await prisma.programme.create({
          data: { name: def.prog, departmentId: dept.id },
        });
      }
      programmes.push(prog);

      await prisma.programmeEntryRule.upsert({
        where: { programmeId_entryModeId: { programmeId: prog.id, entryModeId: utme.id } },
        create: { programmeId: prog.id, entryModeId: utme.id, startLevel: 100, durationYears: 4 },
        update: {},
      });
    }

    const session = await prisma.academicSession.upsert({
      where: { label: '2026/2027' },
      create: {
        label: '2026/2027',
        startYear: 2026,
        startDate: new Date('2026-10-01'),
        isCurrent: true,
      },
      update: { isCurrent: true },
    });

    let rank = await prisma.rank.findFirst({
      where: { name: 'Senior Lecturer', track: RankTrack.ACADEMIC },
    });
    if (!rank) {
      rank = await prisma.rank.create({
        data: {
          name: 'Senior Lecturer',
          track: RankTrack.ACADEMIC,
          salaryStructure: 'CONUASS',
          gradeLevel: '5',
        },
      });
    }

    const state = await prisma.state.findFirstOrThrow({ include: { lgas: { take: 1 } } });
    const lga = state.lgas[0];

    // Seed dedicated benchmark student user + active card for /me/id-card and /verify/:token
    const scaleStudentEmail = 'scale.student@unicross.edu.ng';
    let scaleUser = await prisma.user.findUnique({ where: { email: scaleStudentEmail } });
    if (!scaleUser) {
      const now = new Date();
      const stu = await prisma.student.create({
        data: {
          matricNumber: 'UNI/SCALE/00000',
          firstName: 'Scale',
          lastName: 'Benchmark',
          phone: '+2348099900000',
          email: scaleStudentEmail,
          sex: Sex.FEMALE,
          bloodGroup: BloodGroup.O_POS,
          campusId: campuses[0].id,
          programmeId: programmes[0].id,
          entryModeId: utme.id,
          entrySessionId: session.id,
          level: 200,
          stateId: state.id,
          lgaId: lga.id,
          status: RecordStatus.APPROVED,
          approvedAt: now,
        },
      });
      scaleUser = await prisma.user.create({
        data: {
          email: scaleStudentEmail,
          passwordHash: await argon2.hash('ScalePass#2026'),
          role: Role.STUDENT,
          emailVerifiedAt: now,
          consentAcceptedAt: now,
          studentId: stu.id,
        },
      });
      await prisma.idCard.create({
        data: {
          holderType: HolderType.STUDENT,
          studentId: stu.id,
          cardNumber: 'UCS-000000',
          token: 'scaleVerifyToken12345',
          status: CardStatus.ACTIVE,
          expiryYear: 2030,
        },
      });
    }

    // Seed 50,000 students + cards in batched chunks
    const existingStudents = await prisma.student.count();
    const studentsToInsert = Math.max(0, STUDENT_TARGET - existingStudents);
    const levels = [100, 200, 300, 400];
    const statuses = [
      RecordStatus.APPROVED,
      RecordStatus.APPROVED,
      RecordStatus.APPROVED,
      RecordStatus.PENDING,
      RecordStatus.DRAFT,
    ];
    const now = new Date();

    for (let offset = 0; offset < studentsToInsert; offset += CHUNK_SIZE) {
      const batchLen = Math.min(CHUNK_SIZE, studentsToInsert - offset);
      const studentRows = [];
      const cardRows = [];

      for (let j = 0; j < batchLen; j += 1) {
        const seq = existingStudents + offset + j + 1;
        const id = randomUUID();
        const campus = campuses[seq % campuses.length];
        const prog = programmes[seq % programmes.length];
        const status = statuses[seq % statuses.length];
        const level = levels[seq % levels.length];

        studentRows.push({
          id,
          matricNumber: `UNI/SC/${String(seq).padStart(6, '0')}`,
          firstName: `ScaleStu${seq}`,
          lastName: seq % 50 === 0 ? `TargetSurname${seq}` : `Surname${seq % 500}`,
          phone: `+23480${String(10000000 + seq).slice(-8)}`,
          email: `stu${seq}@scale.unicross.edu.ng`,
          sex: seq % 2 === 0 ? Sex.FEMALE : Sex.MALE,
          bloodGroup: BloodGroup.O_POS,
          campusId: campus.id,
          programmeId: prog.id,
          entryModeId: utme.id,
          entrySessionId: session.id,
          level,
          extraYears: seq % 20 === 0 ? 1 : seq % 97 === 0 ? 3 : 0,
          stateId: state.id,
          lgaId: lga.id,
          status,
          approvedAt: status === RecordStatus.APPROVED ? now : null,
        });

        if (status === RecordStatus.APPROVED) {
          cardRows.push({
            id: randomUUID(),
            holderType: HolderType.STUDENT,
            studentId: id,
            cardNumber: `UCS-${String(seq).padStart(6, '0')}`,
            token: `st_${String(seq).padStart(18, '0')}`,
            status: CardStatus.ACTIVE,
            expiryYear: 2030,
          });
        }
      }

      await prisma.student.createMany({ data: studentRows, skipDuplicates: true });
      if (cardRows.length > 0) {
        await prisma.idCard.createMany({ data: cardRows, skipDuplicates: true });
      }
    }

    // Seed 5,000 staff + cards in batched chunks
    const existingStaff = await prisma.staff.count();
    const staffToInsert = Math.max(0, STAFF_TARGET - existingStaff);
    const staffTypes = [StaffType.ACADEMIC, StaffType.NON_TEACHING, StaffType.LIBRARY];

    for (let offset = 0; offset < staffToInsert; offset += CHUNK_SIZE) {
      const batchLen = Math.min(CHUNK_SIZE, staffToInsert - offset);
      const staffRows = [];
      const cardRows = [];

      for (let j = 0; j < batchLen; j += 1) {
        const seq = existingStaff + offset + j + 1;
        const id = randomUUID();
        const campus = campuses[seq % campuses.length];
        const dept = departments[seq % departments.length];
        const status = statuses[seq % statuses.length];

        staffRows.push({
          id,
          computerNumber: `CT/SC/${String(seq).padStart(5, '0')}`,
          firstName: `ScaleStf${seq}`,
          surname: `StaffSurname${seq % 200}`,
          phone: `+23481${String(10000000 + seq).slice(-8)}`,
          email: `staff${seq}@scale.unicross.edu.ng`,
          sex: seq % 2 === 0 ? Sex.MALE : Sex.FEMALE,
          bloodGroup: BloodGroup.A_POS,
          staffType: staffTypes[seq % staffTypes.length],
          categoryId: staffCat.id,
          campusId: campus.id,
          orgUnitId: dept.id,
          rankId: rank.id,
          salaryStructure: rank.salaryStructure,
          gradeLevel: rank.gradeLevel,
          stateId: state.id,
          lgaId: lga.id,
          status,
          approvedAt: status === RecordStatus.APPROVED ? now : null,
        });

        if (status === RecordStatus.APPROVED) {
          cardRows.push({
            id: randomUUID(),
            holderType: HolderType.STAFF,
            staffId: id,
            cardNumber: `UCT-${String(seq).padStart(6, '0')}`,
            token: `sf_${String(seq).padStart(18, '0')}`,
            status: CardStatus.ACTIVE,
            expiryYear: null,
          });
        }
      }

      await prisma.staff.createMany({ data: staffRows, skipDuplicates: true });
      if (cardRows.length > 0) {
        await prisma.idCard.createMany({ data: cardRows, skipDuplicates: true });
      }
    }

    const [finalStudents, finalStaff, finalCards] = await Promise.all([
      prisma.student.count(),
      prisma.staff.count(),
      prisma.idCard.count(),
    ]);

    console.log(
      JSON.stringify({
        scaleSeed: 'DONE',
        elapsedMs: Date.now() - t0,
        students: finalStudents,
        staff: finalStaff,
        idCards: finalCards,
        benchmarkCampusId: campuses[0].id,
      }),
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
