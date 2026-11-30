import { buildQstashSchedules, runQstashSetup } from '../../scripts/qstash-setup';

describe('QStash setup script', () => {
  it('builds keep-awake and nightly progression schedules from APP_BASE_URL', () => {
    const schedules = buildQstashSchedules('https://api.unicross.edu.ng/');
    expect(schedules).toHaveLength(2);

    expect(schedules[0]).toMatchObject({
      scheduleId: 'unicross-mis-keep-awake',
      destination: 'https://api.unicross.edu.ng/api/v1/health',
      method: 'GET',
      cron: '*/10 * * * *',
    });

    expect(schedules[1]).toMatchObject({
      scheduleId: 'unicross-mis-nightly-progression',
      destination: 'https://api.unicross.edu.ng/api/v1/internal/progression/nightly',
      method: 'POST',
      cron: '0 1 * * *',
    });
  });

  it('prints dry-run JSON output without requiring QSTASH_TOKEN', async () => {
    const prevBase = process.env.APP_BASE_URL;
    const prevToken = process.env.QSTASH_TOKEN;
    process.env.APP_BASE_URL = 'https://mis-api.onrender.com';
    delete process.env.QSTASH_TOKEN;

    const logs: string[] = [];
    const spy = jest.spyOn(console, 'log').mockImplementation((msg?: unknown) => {
      logs.push(String(msg));
    });

    try {
      await runQstashSetup(['--dry-run']);
      expect(logs).toHaveLength(1);
      const parsed = JSON.parse(logs[0]) as {
        dryRun: boolean;
        schedules: Array<{ destination: string; cron: string; method: string }>;
      };
      expect(parsed.dryRun).toBe(true);
      expect(parsed.schedules).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            destination: 'https://mis-api.onrender.com/api/v1/health',
            method: 'GET',
            cron: '*/10 * * * *',
          }),
          expect.objectContaining({
            destination: 'https://mis-api.onrender.com/api/v1/internal/progression/nightly',
            method: 'POST',
            cron: '0 1 * * *',
          }),
        ]),
      );
    } finally {
      spy.mockRestore();
      if (prevBase === undefined) delete process.env.APP_BASE_URL;
      else process.env.APP_BASE_URL = prevBase;
      if (prevToken === undefined) delete process.env.QSTASH_TOKEN;
      else process.env.QSTASH_TOKEN = prevToken;
    }
  });
});
