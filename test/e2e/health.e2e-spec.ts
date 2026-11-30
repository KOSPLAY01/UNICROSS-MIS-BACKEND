import request from 'supertest';
import { StorageService } from '../../src/storage/storage.service';
import { createTestApp, TestAppContext } from './test-app.helper';

describe('Health (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('GET /health responds ok without making any database call', async () => {
    const queryRawSpy = jest.spyOn(ctx.prisma, '$queryRaw');
    const executeRawSpy = jest.spyOn(ctx.prisma, '$executeRaw');

    const res = await request(ctx.server).get('/api/v1/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok' });
    expect(queryRawSpy).not.toHaveBeenCalled();
    expect(executeRawSpy).not.toHaveBeenCalled();

    queryRawSpy.mockRestore();
    executeRawSpy.mockRestore();
  });

  it('GET /health/ready reports database and storage status', async () => {
    const res = await request(ctx.server).get('/api/v1/health/ready').expect(200);
    expect(res.body).toEqual({
      status: 'ready',
      database: 'up',
      storage: { ok: true, mode: 'memory' },
    });

    const storage = ctx.app.get(StorageService);
    const spy = jest
      .spyOn(storage, 'checkHealth')
      .mockResolvedValueOnce({ ok: false, mode: 's3', error: 'Bucket unreachable' });

    const failRes = await request(ctx.server).get('/api/v1/health/ready').expect(503);
    expect(failRes.body).toMatchObject({
      statusCode: 503,
      message: 'Service is not ready',
    });

    spy.mockRestore();
  });
});
