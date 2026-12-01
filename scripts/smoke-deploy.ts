import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as crypto from 'crypto';
import * as readline from 'readline';
import { Pool } from 'pg';
import sharp from 'sharp';
import { PrismaClient } from '../src/generated/prisma/client';

async function promptCode(email: string): Promise<string> {
  if (process.env.SMOKE_VERIFY_CODE) {
    return process.env.SMOKE_VERIFY_CODE.trim();
  }

  if (process.env.SMOKE_SELF_ISSUE_OTP === 'true') {
    const dbUrl = process.env.DATABASE_URL;
    const hmacSecret = process.env.CODE_HMAC_SECRET;
    if (!dbUrl || !hmacSecret) {
      throw new Error('SMOKE_SELF_ISSUE_OTP=true requires DATABASE_URL and CODE_HMAC_SECRET');
    }
    const pool = new Pool({ connectionString: dbUrl, max: 1 });
    const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    try {
      const code = '654321';
      const codeHash = crypto.createHmac('sha256', hmacSecret).update(code).digest('hex');
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      await prisma.verificationCode.updateMany({
        where: { userId: user.id, verifiedAt: null },
        data: { codeHash },
      });
      return code;
    } finally {
      await prisma.$disconnect();
      await pool.end();
    }
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise<string>((resolve) => {
      rl.question(`Enter the 6-digit verification code emailed to ${email}: `, (ans) =>
        resolve(ans.trim()),
      );
    });
  } finally {
    rl.close();
  }
}

async function apiJson<T>(
  url: string,
  init: RequestInit = {},
  expectedStatus?: number,
): Promise<{ status: number; body: T; headers: Headers }> {
  const res = await fetch(url, init);
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    parsed = text;
  }
  if (expectedStatus !== undefined && res.status !== expectedStatus) {
    throw new Error(
      `Expected ${expectedStatus} on ${init.method ?? 'GET'} ${url}, got ${res.status}: ${text}`,
    );
  }
  if (expectedStatus === undefined && !res.ok) {
    throw new Error(`Request failed (${res.status}) on ${init.method ?? 'GET'} ${url}: ${text}`);
  }
  return { status: res.status, body: parsed as T, headers: res.headers };
}

async function main(): Promise<void> {
  const baseUrl = (
    process.env.SMOKE_BASE_URL ||
    process.env.APP_BASE_URL ||
    `http://127.0.0.1:${process.env.PORT || 3000}`
  ).replace(/\/+$/, '');

  // 1. Health & readiness
  const health = await apiJson<{ status: string }>(`${baseUrl}/api/v1/health`, {}, 200);
  if (health.body.status !== 'ok') {
    throw new Error(`Unexpected health payload: ${JSON.stringify(health.body)}`);
  }

  const ready = await apiJson<{ status: string; database: string; storage?: { ok: boolean } }>(
    `${baseUrl}/api/v1/health/ready`,
    {},
    200,
  );
  if (ready.body.status !== 'ready' || ready.body.database !== 'up') {
    throw new Error(`Unexpected readiness payload: ${JSON.stringify(ready.body)}`);
  }

  // 2. Swagger UI
  const swaggerHeaders: Record<string, string> = {};
  if (process.env.SWAGGER_USER && process.env.SWAGGER_PASSWORD) {
    swaggerHeaders.Authorization = `Basic ${Buffer.from(
      `${process.env.SWAGGER_USER}:${process.env.SWAGGER_PASSWORD}`,
    ).toString('base64')}`;
  }
  const docsRes = await fetch(`${baseUrl}/api/docs`, { headers: swaggerHeaders });
  if (!docsRes.ok) {
    throw new Error(`Swagger UI check failed with ${docsRes.status}`);
  }
  const docsHtml = await docsRes.text();
  if (!docsHtml.includes('Swagger UI')) {
    throw new Error('Swagger docs HTML missing Swagger UI marker');
  }

  // 3. Seeded admin login & ensure minimum reference catalog exists
  const adminEmail = process.env.SEED_ADMIN_EMAIL;
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword) {
    throw new Error('SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are required');
  }
  const adminLogin = await apiJson<{ accessToken: string }>(
    `${baseUrl}/api/v1/auth/login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    },
    200,
  );
  const adminHeaders = {
    Authorization: `Bearer ${adminLogin.body.accessToken}`,
    'Content-Type': 'application/json',
  };

  const tag = Date.now().toString(36);

  const campusesRes = await apiJson<{ data: Array<{ id: string }> }>(
    `${baseUrl}/api/v1/lists/campuses`,
    { headers: adminHeaders },
    200,
  );
  const campusId =
    campusesRes.body.data[0]?.id ??
    (
      await apiJson<{ id: string }>(
        `${baseUrl}/api/v1/lists/campuses`,
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ name: `Smoke Campus ${tag}` }),
        },
        201,
      )
    ).body.id;

  const facRes = await apiJson<{ data: Array<{ id: string }> }>(
    `${baseUrl}/api/v1/lists/faculties`,
    { headers: adminHeaders },
    200,
  );
  const facultyId =
    facRes.body.data[0]?.id ??
    (
      await apiJson<{ id: string }>(
        `${baseUrl}/api/v1/lists/faculties`,
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ name: `Smoke Faculty ${tag}`, campusId }),
        },
        201,
      )
    ).body.id;

  const deptRes = await apiJson<{ data: Array<{ id: string; parentId?: string }> }>(
    `${baseUrl}/api/v1/lists/departments?parentId=${facultyId}`,
    { headers: adminHeaders },
    200,
  );
  const departmentId =
    deptRes.body.data[0]?.id ??
    (
      await apiJson<{ id: string }>(
        `${baseUrl}/api/v1/lists/departments`,
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ name: `Smoke Dept ${tag}`, parentId: facultyId, campusId }),
        },
        201,
      )
    ).body.id;

  const progRes = await apiJson<{ data: Array<{ id: string }> }>(
    `${baseUrl}/api/v1/lists/programmes?departmentId=${departmentId}`,
    { headers: adminHeaders },
    200,
  );
  const programmeId =
    progRes.body.data[0]?.id ??
    (
      await apiJson<{ id: string }>(
        `${baseUrl}/api/v1/lists/programmes`,
        {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ name: `B.Sc. Smoke ${tag}`, departmentId }),
        },
        201,
      )
    ).body.id;

  const entryModesRes = await apiJson<{ data: Array<{ id: string; code?: string }> }>(
    `${baseUrl}/api/v1/lists/entry-modes`,
    { headers: adminHeaders },
    200,
  );
  const entryModeId =
    entryModesRes.body.data.find((e) => e.code === 'UTME')?.id ?? entryModesRes.body.data[0].id;

  await apiJson(
    `${baseUrl}/api/v1/programmes/${programmeId}/entry-rules/${entryModeId}`,
    {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ startLevel: 100, durationYears: 4 }),
    },
    200,
  );

  const sessionsRes = await apiJson<{ data: Array<{ id: string; isCurrent?: boolean }> }>(
    `${baseUrl}/api/v1/lists/sessions`,
    { headers: adminHeaders },
    200,
  );
  let sessionId = sessionsRes.body.data[0]?.id;
  if (!sessionId) {
    const createdSess = await apiJson<{ id: string }>(
      `${baseUrl}/api/v1/lists/sessions`,
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          label: `${2020 + (Date.now() % 50)}/${2021 + (Date.now() % 50)}`,
          startYear: 2026,
          startDate: '2026-10-01',
        }),
      },
      201,
    );
    sessionId = createdSess.body.id;
    await apiJson(
      `${baseUrl}/api/v1/sessions/${sessionId}/set-current`,
      { method: 'POST', headers: adminHeaders },
      200,
    );
  }

  // 4. Student registration & verification
  const studentEmail = `smoke.student.${tag}@unicross.edu.ng`;
  const studentPassword = `SmokePass#${tag}99`;
  await apiJson(
    `${baseUrl}/api/v1/auth/register`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'student',
        email: studentEmail,
        phone: '+2348091234567',
        password: studentPassword,
        consent: true,
      }),
    },
    201,
  );

  const verifyCode = await promptCode(studentEmail);
  await apiJson(
    `${baseUrl}/api/v1/auth/verify-email`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: studentEmail, code: verifyCode }),
    },
    200,
  );

  const stuLogin = await apiJson<{ accessToken: string }>(
    `${baseUrl}/api/v1/auth/login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: studentEmail, password: studentPassword }),
    },
    200,
  );
  const stuHeaders = {
    Authorization: `Bearer ${stuLogin.body.accessToken}`,
    'Content-Type': 'application/json',
  };

  // 5. Fetch signup options & fill full draft profile
  const options = await apiJson<{
    states: Array<{ id: string; lgas: Array<{ id: string }> }>;
  }>(`${baseUrl}/api/v1/signup/options`, { headers: stuHeaders }, 200);
  const stateId = options.body.states[0].id;
  const lgaId = options.body.states[0].lgas[0].id;

  const profileSave = await apiJson<{ student: { id: string } }>(
    `${baseUrl}/api/v1/me/profile`,
    {
      method: 'PUT',
      headers: stuHeaders,
      body: JSON.stringify({
        matricNumber: `UNI/SMK/${tag.toUpperCase()}`,
        firstName: 'Smoke',
        lastName: 'Tester',
        phone: '+2348091234567',
        address: '1 Smoke Way',
        sex: 'FEMALE',
        maritalStatus: 'SINGLE',
        bloodGroup: 'O+',
        campusId,
        facultyId,
        departmentId,
        programmeId,
        entryModeId,
        entrySessionId: sessionId,
        stateId,
        lgaId,
        guardians: [
          {
            name: 'Smoke Guardian',
            phone: '+2348090001111',
            address: '1 Smoke Way',
            relationship: 'FATHER',
          },
        ],
      }),
    },
    200,
  );
  const studentId = profileSave.body.student.id;

  // 6. Upload passport photo via presigned URL -> confirm -> submit
  const jpegBuf = await sharp({
    create: { width: 640, height: 800, channels: 3, background: { r: 20, g: 75, b: 145 } },
  })
    .jpeg({ quality: 90 })
    .toBuffer();

  const uploadUrlRes = await apiJson<{ uploadUrl: string; key: string }>(
    `${baseUrl}/api/v1/me/photo/upload-url`,
    {
      method: 'POST',
      headers: stuHeaders,
      body: JSON.stringify({ contentType: 'image/jpeg', sizeBytes: jpegBuf.length }),
    },
    200,
  );

  if (!uploadUrlRes.body.uploadUrl.startsWith('http')) {
    throw new Error(
      `Expected HTTP(S) presigned uploadUrl for deploy smoke test, got ${uploadUrlRes.body.uploadUrl}`,
    );
  }
  const putRes = await fetch(uploadUrlRes.body.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'image/jpeg' },
    body: new Uint8Array(jpegBuf),
  });
  if (!putRes.ok) {
    throw new Error(`Presigned PUT to bucket failed with ${putRes.status}`);
  }

  await apiJson(
    `${baseUrl}/api/v1/me/photo/confirm`,
    {
      method: 'POST',
      headers: stuHeaders,
      body: JSON.stringify({ key: uploadUrlRes.body.key }),
    },
    200,
  );

  await apiJson(
    `${baseUrl}/api/v1/me/profile/submit`,
    { method: 'POST', headers: stuHeaders },
    200,
  );

  // 7. Admin approve -> virtual card -> admin single PDF -> public verify
  await apiJson(
    `${baseUrl}/api/v1/students/${studentId}/approve`,
    { method: 'POST', headers: adminHeaders },
    200,
  );

  const virtualCard = await apiJson<{ id: string; cardNumber: string; qrSvg: string }>(
    `${baseUrl}/api/v1/me/id-card`,
    { headers: stuHeaders },
    200,
  );

  const adminCards = await apiJson<{ data: Array<{ id: string; token: string }> }>(
    `${baseUrl}/api/v1/id-cards?q=${encodeURIComponent(virtualCard.body.cardNumber)}`,
    { headers: adminHeaders },
    200,
  );
  const issuedCard = adminCards.body.data.find((c) => c.id === virtualCard.body.id);
  if (!issuedCard) {
    throw new Error('Issued card missing from GET /id-cards');
  }

  const singlePdf = await apiJson<{ downloadUrl: string }>(
    `${baseUrl}/api/v1/id-cards/${issuedCard.id}/pdf`,
    { headers: adminHeaders },
    200,
  );
  const pdfRes = await fetch(singlePdf.body.downloadUrl);
  if (!pdfRes.ok) {
    throw new Error(`Single PDF download failed with ${pdfRes.status}`);
  }
  const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
  if (pdfBytes.subarray(0, 4).toString('ascii') !== '%PDF') {
    throw new Error('Downloaded card file did not start with %PDF');
  }

  const verifyValid = await apiJson<{ status: string; name: string }>(
    `${baseUrl}/api/v1/verify/${issuedCard.token}`,
    {},
    200,
  );
  if (verifyValid.body.status !== 'VALID') {
    throw new Error(`Expected VALID verify status, got ${JSON.stringify(verifyValid.body)}`);
  }

  // 8. Cleanly deactivate smoke student and verify REVOKED
  await apiJson(
    `${baseUrl}/api/v1/students/${studentId}/status`,
    {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ status: 'INACTIVE', reason: 'Smoke test cleanup' }),
    },
    200,
  );
  const verifyRevoked = await apiJson<{ status: string }>(
    `${baseUrl}/api/v1/verify/${issuedCard.token}`,
    {},
    200,
  );
  if (verifyRevoked.body.status !== 'REVOKED') {
    throw new Error(`Expected REVOKED verify status, got ${JSON.stringify(verifyRevoked.body)}`);
  }

  console.log(
    JSON.stringify({
      deploySmoke: 'PASSED',
      baseUrl,
      studentId,
      cardNumber: virtualCard.body.cardNumber,
      pdfBytes: pdfBytes.length,
      verifyLifecycle: ['VALID', 'REVOKED'],
    }),
  );
}

main().catch((err) => {
  console.error('Deploy smoke test failed:', err);
  process.exit(1);
});
