import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { PrismaClient, Role } from '../src/generated/prisma/client';

interface StateSeedEntry {
  name: string;
  code: string;
  lgas: string[];
}

export async function runSeed(prisma: PrismaClient): Promise<void> {
  // 1. Seed initial Admin user if configured and not already present
  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;

  if (adminEmail && adminPassword) {
    const existingAdmin = await prisma.user.findUnique({
      where: { email: adminEmail },
      select: { id: true },
    });

    if (!existingAdmin) {
      const now = new Date();
      const passwordHash = await argon2.hash(adminPassword);
      await prisma.user.create({
        data: {
          email: adminEmail,
          passwordHash,
          role: Role.ADMIN,
          emailVerifiedAt: now,
          consentAcceptedAt: now,
        },
      });
    }
  }

  // 2. Seed Entry Modes
  await prisma.entryMode.createMany({
    data: [
      { code: 'UTME', name: 'UTME' },
      { code: 'DIRECT_ENTRY', name: 'Direct Entry' },
    ],
    skipDuplicates: true,
  });

  // 3. Seed Staff Categories
  await prisma.staffCategory.createMany({
    data: [
      { code: 'PERMANENT', name: 'Permanent' },
      { code: 'CONTRACT', name: 'Contract' },
      { code: 'VISITING', name: 'Visiting' },
      { code: 'SABBATICAL', name: 'Sabbatical' },
    ],
    skipDuplicates: true,
  });

  // 4. Seed Default Progression Settings (only if missing)
  const defaultSettings: Array<{ key: string; value: number }> = [
    { key: 'maxExtraYears', value: 2 },
    { key: 'undoWindowDays', value: 7 },
  ];

  for (const setting of defaultSettings) {
    const existing = await prisma.setting.findUnique({
      where: { key: setting.key },
      select: { key: true },
    });
    if (!existing) {
      await prisma.setting.create({
        data: {
          key: setting.key,
          value: setting.value,
        },
      });
    }
  }

  // 5. Seed Card Counters
  await prisma.cardCounter.createMany({
    data: [
      { prefix: 'UCS', lastValue: 0 },
      { prefix: 'UCT', lastValue: 0 },
    ],
    skipDuplicates: true,
  });

  // 6. Seed 36 Nigerian States + FCT and all 774 LGAs
  const dataPath = path.resolve(__dirname, 'seed-data', 'ng-states-lgas.json');
  const raw = fs.readFileSync(dataPath, 'utf8');
  const statesData = JSON.parse(raw) as StateSeedEntry[];

  await prisma.state.createMany({
    data: statesData.map((s) => ({ name: s.name, code: s.code })),
    skipDuplicates: true,
  });

  const dbStates = await prisma.state.findMany({
    select: { id: true, code: true },
  });
  const stateIdByCode = new Map(dbStates.map((s) => [s.code, s.id]));

  const lgaRows: Array<{ stateId: string; name: string }> = [];
  for (const state of statesData) {
    const stateId = stateIdByCode.get(state.code);
    if (!stateId) {
      throw new Error(`Missing seeded state for code ${state.code}`);
    }
    for (const lgaName of state.lgas) {
      lgaRows.push({ stateId, name: lgaName });
    }
  }

  await prisma.lga.createMany({
    data: lgaRows,
    skipDuplicates: true,
  });
}

async function main(): Promise<void> {
  const connectionString =
    process.env.DATABASE_URL_UNPOOLED || process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL_UNPOOLED, DIRECT_URL, or DATABASE_URL is required to run seed');
  }

  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    await runSeed(prisma);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
