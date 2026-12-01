import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { Pool } from 'pg';
import { validatePasswordStrength } from '../src/auth/password-policy';
import { PrismaClient, Role } from '../src/generated/prisma/client';

export interface CreateAdminInput {
  email: string;
  password: string;
}

export async function createAdminAccount(
  prisma: Pick<PrismaClient, 'user'>,
  input: CreateAdminInput,
): Promise<{ id: string; role: Role }> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('A valid admin email address is required');
  }

  const strengthError = validatePasswordStrength(input.password, email);
  if (strengthError) {
    throw new Error(strengthError);
  }

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existing) {
    throw new Error(`Account with this email already exists [id=${existing.id}]`);
  }

  const now = new Date();
  const passwordHash = await argon2.hash(input.password);
  const created = await prisma.user.create({
    data: {
      email,
      passwordHash,
      role: Role.ADMIN,
      emailVerifiedAt: now,
      consentAcceptedAt: now,
    },
    select: { id: true, role: true },
  });

  return created;
}

function readArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main(): Promise<void> {
  const email = readArg('--email') ?? process.env.ADMIN_EMAIL;
  const password = readArg('--password') ?? process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    throw new Error(
      'Usage: pnpm admin:create -- --email <admin@domain> --password <strong-password> (or set ADMIN_EMAIL & ADMIN_PASSWORD)',
    );
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  const pool = new Pool({ connectionString, max: 2 });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    const created = await createAdminAccount(prisma, { email, password });
    console.log(JSON.stringify({ status: 'CREATED', id: created.id, role: created.role }));
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

const isDirectRun =
  typeof require !== 'undefined' &&
  typeof module !== 'undefined' &&
  require.main === module;

if (isDirectRun || process.argv[1]?.endsWith('create-admin.ts')) {
  main().catch((err) => {
    console.error('Failed to create admin account:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
