import 'dotenv/config';

async function main(): Promise<void> {
  const baseUrl = (
    process.env.SMOKE_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`
  ).replace(/\/+$/, '');

  // 1. Liveness
  const healthRes = await fetch(`${baseUrl}/api/v1/health`);
  if (!healthRes.ok) {
    throw new Error(`Health check failed with status ${healthRes.status}`);
  }
  const healthJson = (await healthRes.json()) as { status: string };
  if (healthJson.status !== 'ok') {
    throw new Error(`Unexpected health payload: ${JSON.stringify(healthJson)}`);
  }

  // 2. Readiness
  const readyRes = await fetch(`${baseUrl}/api/v1/health/ready`);
  if (!readyRes.ok) {
    throw new Error(`Readiness check failed with status ${readyRes.status}`);
  }
  const readyJson = (await readyRes.json()) as { status: string; database: string };
  if (readyJson.status !== 'ready' || readyJson.database !== 'up') {
    throw new Error(`Unexpected readiness payload: ${JSON.stringify(readyJson)}`);
  }

  // 3. Swagger docs (supports production Basic Auth)
  const headers: Record<string, string> = {};
  if (process.env.SWAGGER_USER && process.env.SWAGGER_PASSWORD) {
    const token = Buffer.from(
      `${process.env.SWAGGER_USER}:${process.env.SWAGGER_PASSWORD}`,
    ).toString('base64');
    headers.Authorization = `Basic ${token}`;
  }

  const docsRes = await fetch(`${baseUrl}/api/docs`, { headers });
  if (!docsRes.ok) {
    throw new Error(`Swagger docs page failed with status ${docsRes.status}`);
  }
  const docsHtml = await docsRes.text();
  if (!docsHtml.includes('Swagger UI')) {
    throw new Error('Swagger docs HTML did not include expected Swagger UI marker');
  }

  const specRes = await fetch(`${baseUrl}/api/docs-json`, { headers });
  if (!specRes.ok) {
    throw new Error(`OpenAPI spec endpoint failed with status ${specRes.status}`);
  }

  // 4. Seeded admin login & /auth/me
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
  const loginJson = (await loginRes.json()) as {
    accessToken: string;
    user: { role: string };
  };
  if (!loginJson.accessToken || loginJson.user?.role !== 'ADMIN') {
    throw new Error(`Unexpected login response: ${JSON.stringify(loginJson)}`);
  }

  const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${loginJson.accessToken}` },
  });
  if (!meRes.ok) {
    throw new Error(`/auth/me failed with status ${meRes.status}`);
  }

  console.log(
    JSON.stringify({
      smokeTest: 'PASSED',
      baseUrl,
      health: healthJson.status,
      ready: readyJson.status,
      docsLoaded: true,
      adminLoginRole: loginJson.user.role,
    }),
  );
}

main().catch((err) => {
  console.error('Phase 1 smoke test failed:', err);
  process.exit(1);
});
