import { runSeed } from '../../prisma/seed';
import { createTestApp, TestAppContext } from './test-app.helper';

describe('Seed Idempotency (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('seeds states, LGAs, entry modes, settings, categories, and admin without duplicating on rerun', async () => {
    const stateCount1 = await ctx.prisma.state.count();
    const lgaCount1 = await ctx.prisma.lga.count();
    const entryModeCount1 = await ctx.prisma.entryMode.count();
    const categoryCount1 = await ctx.prisma.staffCategory.count();
    const settingCount1 = await ctx.prisma.setting.count();
    const admin1 = await ctx.prisma.user.findUniqueOrThrow({
      where: { email: process.env.SEED_ADMIN_EMAIL!.toLowerCase() },
    });

    expect(stateCount1).toBe(37);
    expect(lgaCount1).toBe(774);
    expect(entryModeCount1).toBe(2);
    expect(categoryCount1).toBeGreaterThanOrEqual(1);
    expect(settingCount1).toBe(2);
    expect(admin1.role).toBe('ADMIN');
    expect(admin1.emailVerifiedAt).not.toBeNull();

    await runSeed(ctx.prisma);

    expect(await ctx.prisma.state.count()).toBe(stateCount1);
    expect(await ctx.prisma.lga.count()).toBe(lgaCount1);
    expect(await ctx.prisma.entryMode.count()).toBe(entryModeCount1);
    expect(await ctx.prisma.staffCategory.count()).toBe(categoryCount1);
    expect(await ctx.prisma.setting.count()).toBe(settingCount1);
    expect(await ctx.prisma.user.count()).toBe(1);

    const admin2 = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: admin1.id },
    });
    expect(admin2.updatedAt.getTime()).toBe(admin1.updatedAt.getTime());
  });
});
