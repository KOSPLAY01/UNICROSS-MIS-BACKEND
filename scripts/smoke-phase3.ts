import 'dotenv/config';

async function main(): Promise<void> {
  const baseUrl = (
    process.env.SMOKE_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`
  ).replace(/\/+$/, '');

  // 1. Health + readiness
  const healthRes = await fetch(`${baseUrl}/api/v1/health`);
  if (!healthRes.ok) {
    throw new Error(`Health check failed with status ${healthRes.status}`);
  }
  const healthJson = (await healthRes.json()) as { status: string };
  if (healthJson.status !== 'ok') {
    throw new Error(`Unexpected health payload: ${JSON.stringify(healthJson)}`);
  }

  const readyRes = await fetch(`${baseUrl}/api/v1/health/ready`);
  if (!readyRes.ok) {
    const body = await readyRes.text();
    throw new Error(`Readiness check failed with status ${readyRes.status}: ${body}`);
  }
  const readyJson = (await readyRes.json()) as { status: string; database: string };
  if (readyJson.status !== 'ready' || readyJson.database !== 'up') {
    throw new Error(`Unexpected readiness payload: ${JSON.stringify(readyJson)}`);
  }

  // 2. Swagger docs
  const swaggerHeaders: Record<string, string> = {};
  if (process.env.SWAGGER_USER && process.env.SWAGGER_PASSWORD) {
    const token = Buffer.from(
      `${process.env.SWAGGER_USER}:${process.env.SWAGGER_PASSWORD}`,
    ).toString('base64');
    swaggerHeaders.Authorization = `Basic ${token}`;
  }
  const docsRes = await fetch(`${baseUrl}/api/docs`, { headers: swaggerHeaders });
  if (!docsRes.ok) {
    throw new Error(`Swagger docs page failed with status ${docsRes.status}`);
  }
  const docsHtml = await docsRes.text();
  if (!docsHtml.includes('Swagger UI')) {
    throw new Error('Swagger docs HTML did not include expected Swagger UI marker');
  }

  // 3. Seeded admin login
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are required for smoke test');
  }
  const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!loginRes.ok) {
    throw new Error(`Admin login failed with status ${loginRes.status}`);
  }
  const loginJson = (await loginRes.json()) as { accessToken: string };
  const adminHeaders = {
    Authorization: `Bearer ${loginJson.accessToken}`,
  };

  // 4. Import template download (students XLSX PK header)
  const tplRes = await fetch(`${baseUrl}/api/v1/imports/templates/students`, {
    headers: adminHeaders,
  });
  if (!tplRes.ok) {
    throw new Error(`Template download failed with status ${tplRes.status}`);
  }
  const tplBuf = Buffer.from(await tplRes.arrayBuffer());
  if (tplBuf.subarray(0, 2).toString('ascii') !== 'PK') {
    throw new Error('Downloaded template did not return valid XLSX zip magic bytes');
  }

  // 5. Extra-year exceedsMax filter & progression runs list
  const exceedsRes = await fetch(`${baseUrl}/api/v1/students?exceedsMax=true`, {
    headers: adminHeaders,
  });
  if (!exceedsRes.ok) {
    throw new Error(`GET /students?exceedsMax=true failed with status ${exceedsRes.status}`);
  }

  const runsRes = await fetch(`${baseUrl}/api/v1/progression/runs`, { headers: adminHeaders });
  if (!runsRes.ok) {
    throw new Error(`GET /progression/runs failed with status ${runsRes.status}`);
  }

  console.log(
    JSON.stringify({
      smokeTest: 'PASSED',
      baseUrl,
      health: healthJson.status,
      ready: readyJson.status,
      docsLoaded: true,
      templateBytes: tplBuf.length,
      exceedsMaxFilterOk: true,
      progressionRunsOk: true,
    }),
  );
}

main().catch((err) => {
  console.error('Phase 3 smoke test failed:', err);
  process.exit(1);
});
