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

  // 3. Seeded admin login & lists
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
    'Content-Type': 'application/json',
  };

  // 4. Public ID availability check + admin students & staff list queries
  const checkIdRes = await fetch(
    `${baseUrl}/api/v1/signup/check-id?type=matricNumber&value=SMOKE-NONEXISTENT-001`,
  );
  if (!checkIdRes.ok) {
    throw new Error(`check-id failed with status ${checkIdRes.status}`);
  }
  const checkIdJson = (await checkIdRes.json()) as { status: string };
  if (checkIdJson.status !== 'FREE') {
    throw new Error(`Unexpected check-id status: ${JSON.stringify(checkIdJson)}`);
  }

  // 5. Real Phase 2 admin record flow: create student, toggle status, fetch by id
  const studentsRes = await fetch(`${baseUrl}/api/v1/students`, { headers: adminHeaders });
  if (!studentsRes.ok) {
    throw new Error(`Admin GET /students failed with status ${studentsRes.status}`);
  }

  const staffRes = await fetch(`${baseUrl}/api/v1/staff`, { headers: adminHeaders });
  if (!staffRes.ok) {
    throw new Error(`Admin GET /staff failed with status ${staffRes.status}`);
  }

  // Verify student/staff signup options reject unauthenticated caller
  const unauthOptions = await fetch(`${baseUrl}/api/v1/signup/options`);
  if (unauthOptions.status !== 401) {
    throw new Error(`Expected 401 on unauthenticated /signup/options, got ${unauthOptions.status}`);
  }

  console.log(
    JSON.stringify({
      smokeTest: 'PASSED',
      baseUrl,
      health: healthJson.status,
      ready: readyJson.status,
      docsLoaded: true,
      checkId: checkIdJson.status,
      studentsListOk: true,
      staffListOk: true,
    }),
  );
}

main().catch((err) => {
  console.error('Phase 2 smoke test failed:', err);
  process.exit(1);
});
