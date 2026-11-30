import 'dotenv/config';
import { Client } from '@upstash/qstash';

export interface QstashScheduleSpec {
  scheduleId: string;
  destination: string;
  method: 'GET' | 'POST';
  cron: string;
  description: string;
}

export function buildQstashSchedules(appBaseUrl: string): QstashScheduleSpec[] {
  const baseUrl = appBaseUrl.replace(/\/+$/, '');
  return [
    {
      scheduleId: 'unicross-mis-keep-awake',
      destination: `${baseUrl}/api/v1/health`,
      method: 'GET',
      cron: '*/10 * * * *',
      description: 'Keep Render free instance warm without touching Postgres',
    },
    {
      scheduleId: 'unicross-mis-nightly-progression',
      destination: `${baseUrl}/api/v1/internal/progression/nightly`,
      method: 'POST',
      cron: '0 1 * * *',
      description: 'Nightly level progression trigger (01:00 UTC = 02:00 Africa/Lagos)',
    },
  ];
}

export async function runQstashSetup(argv: string[]): Promise<void> {
  const isDryRun = argv.includes('--dry-run');
  const appBaseUrl = process.env.APP_BASE_URL;
  if (!appBaseUrl) {
    throw new Error('APP_BASE_URL is required');
  }

  const schedules = buildQstashSchedules(appBaseUrl);

  if (isDryRun) {
    console.log(JSON.stringify({ dryRun: true, schedules }, null, 2));
    return;
  }

  const token = process.env.QSTASH_TOKEN;
  if (!token) {
    throw new Error('QSTASH_TOKEN is required unless --dry-run is specified');
  }

  const client = new Client({ token });

  for (const spec of schedules) {
    await client.schedules.create({
      scheduleId: spec.scheduleId,
      destination: spec.destination,
      method: spec.method,
      cron: spec.cron,
      body: spec.method === 'POST' ? JSON.stringify({ source: 'qstash-nightly' }) : undefined,
      headers: spec.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
    });
    console.log(`Synced QStash schedule: ${spec.scheduleId} -> ${spec.method} ${spec.destination}`);
  }
}

if (require.main === module) {
  runQstashSetup(process.argv.slice(2)).catch((err) => {
    console.error('QStash setup failed:', err);
    process.exit(1);
  });
}
