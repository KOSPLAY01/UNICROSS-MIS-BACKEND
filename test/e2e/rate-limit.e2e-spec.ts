import request from 'supertest';
import { createTestApp, TestAppContext } from './test-app.helper';

describe('Rate Limiting (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp({
      envOverrides: {
        THROTTLE_LOGIN_LIMIT: '3',
        THROTTLE_LOGIN_TTL_MS: '1000',
      },
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('returns 429 on login after limit and resets after the TTL window', async () => {
    const server = ctx.server;
    const payload = {
      email: 'nonexistent.ratelimit@unicross.edu.ng',
      password: 'AnyPassword#123',
    };

    for (let i = 0; i < 3; i++) {
      await request(server).post('/api/v1/auth/login').send(payload).expect(401);
    }

    const throttled = await request(server).post('/api/v1/auth/login').send(payload).expect(429);
    expect(throttled.body).toMatchObject({
      statusCode: 429,
    });

    await new Promise((resolve) => setTimeout(resolve, 1150));

    await request(server).post('/api/v1/auth/login').send(payload).expect(401);
  });
});
