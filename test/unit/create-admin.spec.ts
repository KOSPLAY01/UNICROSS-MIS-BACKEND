import * as argon2 from 'argon2';
import { createAdminAccount } from '../../scripts/create-admin';
import { Role } from '../../src/generated/prisma/client';

describe('create-admin script helper', () => {
  it('validates email and password policy, hashes with argon2, and rejects duplicates', async () => {
    const store = new Map<
      string,
      { id: string; email: string; passwordHash: string; role: Role }
    >();
    const fakePrisma = {
      user: {
        findUnique: ({ where }: { where: { email: string } }) => {
          const hit = store.get(where.email);
          return Promise.resolve(hit ? { id: hit.id } : null);
        },
        create: ({ data }: { data: { email: string; passwordHash: string; role: Role } }) => {
          const row = { id: 'admin-uuid-1', ...data };
          store.set(data.email, row);
          return Promise.resolve({ id: row.id, role: row.role });
        },
      },
    };

    await expect(
      createAdminAccount(fakePrisma as never, {
        email: 'not-an-email',
        password: 'StrongPassword#1',
      }),
    ).rejects.toThrow(/valid admin email/i);

    await expect(
      createAdminAccount(fakePrisma as never, {
        email: 'admin2@unicross.edu.ng',
        password: 'password123',
      }),
    ).rejects.toThrow(/too common/i);

    const created = await createAdminAccount(fakePrisma as never, {
      email: ' Admin2@Unicross.edu.ng ',
      password: 'VeryStrongAdminPass#2026',
    });
    expect(created).toEqual({ id: 'admin-uuid-1', role: Role.ADMIN });

    const saved = store.get('admin2@unicross.edu.ng');
    expect(saved).toBeDefined();
    expect(await argon2.verify(saved!.passwordHash, 'VeryStrongAdminPass#2026')).toBe(true);

    await expect(
      createAdminAccount(fakePrisma as never, {
        email: 'admin2@unicross.edu.ng',
        password: 'VeryStrongAdminPass#2026',
      }),
    ).rejects.toThrow(/already exists/i);
  });
});
