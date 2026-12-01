import 'dotenv/config';
import autocannon from 'autocannon';

export interface EndpointLoadSummary {
  name: string;
  method: string;
  path: string;
  requestsPerSec: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  non2xx: number;
  errors: number;
  timeouts: number;
}

export interface LoadSuiteOptions {
  baseUrl: string;
  adminEmail: string;
  adminPassword: string;
  studentEmail: string;
  studentPassword: string;
  verifyToken: string;
  campusId?: string;
  searchQuery?: string;
  smoke?: boolean;
}

async function runSingleBenchmark(opts: {
  name: string;
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  durationSec: number;
  connections: number;
}): Promise<EndpointLoadSummary> {
  // Warm up concurrent connection pool sockets, route JIT, and query plan before timed measurement.
  await Promise.all(
    Array.from({ length: opts.connections }, () =>
      fetch(opts.url, {
        method: opts.method ?? 'GET',
        headers: opts.headers,
        body: opts.body,
      }).catch(() => undefined),
    ),
  );

  const result = await autocannon({
    url: opts.url,
    method: opts.method ?? 'GET',
    headers: opts.headers,
    body: opts.body,
    duration: opts.durationSec,
    connections: opts.connections,
    timeout: 15,
  });

  const lat = result.latency as unknown as {
    p50: number;
    p95?: number;
    p97_5?: number;
    p99: number;
  };
  const p95 = typeof lat.p95 === 'number' ? lat.p95 : (lat.p97_5 ?? lat.p99);

  return {
    name: opts.name,
    method: opts.method ?? 'GET',
    path: new URL(opts.url).pathname + new URL(opts.url).search,
    requestsPerSec: Math.round(result.requests.average * 10) / 10,
    p50Ms: lat.p50,
    p95Ms: p95,
    p99Ms: lat.p99,
    non2xx: result.non2xx,
    errors: result.errors,
    timeouts: result.timeouts,
  };
}

export async function runLoadSuite(options: LoadSuiteOptions): Promise<EndpointLoadSummary[]> {
  const base = options.baseUrl.replace(/\/+$/, '');
  const durationSec = options.smoke ? 2 : 8;
  const connections = options.smoke ? 5 : 15;

  const adminLoginRes = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: options.adminEmail, password: options.adminPassword }),
  });
  if (!adminLoginRes.ok) {
    throw new Error(`Admin login failed with ${adminLoginRes.status}`);
  }
  const { accessToken: adminToken } = (await adminLoginRes.json()) as { accessToken: string };

  const studentLoginRes = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: options.studentEmail, password: options.studentPassword }),
  });
  if (!studentLoginRes.ok) {
    throw new Error(`Student login failed with ${studentLoginRes.status}`);
  }
  const { accessToken: studentToken } = (await studentLoginRes.json()) as {
    accessToken: string;
  };

  let campusId = options.campusId;
  if (!campusId) {
    const campusesRes = await fetch(`${base}/api/v1/lists/campuses`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (campusesRes.ok) {
      const campJson = (await campusesRes.json()) as { data?: Array<{ id: string }> };
      campusId = campJson.data?.[0]?.id;
    }
  }

  const filterQs = campusId
    ? `campusId=${encodeURIComponent(campusId)}&status=APPROVED&level=200&limit=25`
    : 'status=APPROVED&level=200&limit=25';
  const searchQ = encodeURIComponent(options.searchQuery ?? 'TargetSurname');

  const summaries: EndpointLoadSummary[] = [];

  // Argon2 login concurrency intentionally lower to reflect interactive logins realistically
  summaries.push(
    await runSingleBenchmark({
      name: 'POST /auth/login',
      method: 'POST',
      url: `${base}/api/v1/auth/login`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: options.studentEmail, password: options.studentPassword }),
      durationSec,
      connections: options.smoke ? 2 : 4,
    }),
  );

  // Let Argon2 worker threads and GC settle before benchmarking read endpoints
  await new Promise((r) => setTimeout(r, 200));

  summaries.push(
    await runSingleBenchmark({
      name: 'GET /students (filtered)',
      url: `${base}/api/v1/students?${filterQs}`,
      headers: { Authorization: `Bearer ${adminToken}` },
      durationSec,
      connections,
    }),
  );

  summaries.push(
    await runSingleBenchmark({
      name: 'GET /students (search q)',
      url: `${base}/api/v1/students?q=${searchQ}&limit=25`,
      headers: { Authorization: `Bearer ${adminToken}` },
      durationSec,
      connections,
    }),
  );

  summaries.push(
    await runSingleBenchmark({
      name: 'GET /verify/:token',
      url: `${base}/api/v1/verify/${encodeURIComponent(options.verifyToken)}`,
      durationSec,
      connections,
    }),
  );

  summaries.push(
    await runSingleBenchmark({
      name: 'GET /me/id-card',
      url: `${base}/api/v1/me/id-card`,
      headers: { Authorization: `Bearer ${studentToken}` },
      durationSec,
      connections,
    }),
  );

  for (const s of summaries) {
    if (s.non2xx > 0 || s.errors > 0 || s.timeouts > 0) {
      throw new Error(`Load check failed on ${s.name}: ${JSON.stringify(s)}`);
    }
  }

  const listSummary = summaries.find((s) => s.name === 'GET /students (filtered)');
  const searchSummary = summaries.find((s) => s.name === 'GET /students (search q)');
  const verifySummary = summaries.find((s) => s.name === 'GET /verify/:token');

  if (listSummary && listSummary.p95Ms >= 500) {
    throw new Error(`Filtered list p95 (${listSummary.p95Ms}ms) exceeded 500ms budget`);
  }
  if (searchSummary && searchSummary.p95Ms >= 500) {
    throw new Error(`Search p95 (${searchSummary.p95Ms}ms) exceeded 500ms budget`);
  }
  if (verifySummary && verifySummary.p95Ms >= 300) {
    throw new Error(`Verify p95 (${verifySummary.p95Ms}ms) exceeded 300ms budget`);
  }

  return summaries;
}

const isDirectRun =
  typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module;

if (isDirectRun || process.argv[1]?.endsWith('load-test.ts')) {
  const smoke = process.argv.includes('--smoke');
  const baseUrl = process.env.LOAD_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;

  runLoadSuite({
    baseUrl,
    adminEmail: process.env.SEED_ADMIN_EMAIL || 'admin@unicross.edu.ng',
    adminPassword: process.env.SEED_ADMIN_PASSWORD || 'ChangeMeAdmin123!',
    studentEmail: process.env.LOAD_STUDENT_EMAIL || 'scale.student@unicross.edu.ng',
    studentPassword: process.env.LOAD_STUDENT_PASSWORD || 'ScalePass#2026',
    verifyToken: process.env.LOAD_VERIFY_TOKEN || 'scaleVerifyToken12345',
    searchQuery: process.env.LOAD_SEARCH_QUERY || 'TargetSurname',
    smoke,
  })
    .then((results) => {
      console.log(JSON.stringify({ mode: smoke ? 'smoke' : 'full', results }, null, 2));
    })
    .catch((err) => {
      console.error('Load test failed:', err);
      process.exit(1);
    });
}
