import 'dotenv/config';
import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { AppConfigService } from '../src/config/app-config.service';
import { validateEnv } from '../src/config/env.validation';
import { S3StorageService } from '../src/storage/s3-storage.service';

async function verifyHttpEndpoints(baseUrl: string): Promise<Record<string, unknown>> {
  const healthRes = await fetch(`${baseUrl}/api/v1/health`);
  if (!healthRes.ok) {
    throw new Error(`Health check failed with HTTP ${healthRes.status}`);
  }
  const healthJson = (await healthRes.json()) as { status: string };
  if (healthJson.status !== 'ok') {
    throw new Error(`Unexpected health payload: ${JSON.stringify(healthJson)}`);
  }

  const readyRes = await fetch(`${baseUrl}/api/v1/health/ready`);
  const readyJson = (await readyRes.json()) as {
    status?: string;
    database?: string;
    storage?: { ok: boolean; mode: string; error?: string };
    details?: {
      database?: string;
      storage?: { ok: boolean; mode: string; error?: string };
    };
  };

  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be set for auth verification');
  }

  const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!loginRes.ok) {
    throw new Error(`Login failed with HTTP ${loginRes.status}`);
  }
  const loginJson = (await loginRes.json()) as {
    accessToken: string;
    user: { role: string };
  };
  const setCookie = loginRes.headers.get('set-cookie');
  const cookieHeader = setCookie ? setCookie.split(';')[0] : '';
  if (!loginJson.accessToken || !cookieHeader || loginJson.user?.role !== 'ADMIN') {
    throw new Error('Unexpected login response or missing refresh cookie');
  }

  const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${loginJson.accessToken}` },
  });
  if (!meRes.ok) {
    throw new Error(`/auth/me failed with HTTP ${meRes.status}`);
  }

  const entryModesRes = await fetch(`${baseUrl}/api/v1/lists/entry-modes?limit=10`, {
    headers: { Authorization: `Bearer ${loginJson.accessToken}` },
  });
  if (!entryModesRes.ok) {
    throw new Error(`Entry modes query failed with HTTP ${entryModesRes.status}`);
  }
  const entryModesJson = (await entryModesRes.json()) as {
    items?: unknown[];
    data?: unknown[];
    total?: number;
    meta?: { total?: number };
  };

  const staffCatsRes = await fetch(`${baseUrl}/api/v1/lists/staff-categories?limit=10`, {
    headers: { Authorization: `Bearer ${loginJson.accessToken}` },
  });
  if (!staffCatsRes.ok) {
    throw new Error(`Staff categories query failed with HTTP ${staffCatsRes.status}`);
  }
  const staffCatsJson = (await staffCatsRes.json()) as {
    items?: unknown[];
    data?: unknown[];
    total?: number;
    meta?: { total?: number };
  };

  const progressionRes = await fetch(`${baseUrl}/api/v1/settings/progression`, {
    headers: { Authorization: `Bearer ${loginJson.accessToken}` },
  });
  if (!progressionRes.ok) {
    throw new Error(`/settings/progression failed with HTTP ${progressionRes.status}`);
  }

  const auditRes = await fetch(`${baseUrl}/api/v1/audit-logs?limit=5`, {
    headers: { Authorization: `Bearer ${loginJson.accessToken}` },
  });
  if (!auditRes.ok) {
    throw new Error(`/audit-logs failed with HTTP ${auditRes.status}`);
  }
  const auditJson = (await auditRes.json()) as {
    items?: unknown[];
    data?: unknown[];
    meta?: { total?: number };
  };

  const refreshRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: cookieHeader },
  });
  if (!refreshRes.ok) {
    throw new Error(`/auth/refresh failed with HTTP ${refreshRes.status}`);
  }
  const refreshedJson = (await refreshRes.json()) as { accessToken: string };
  const refreshedCookie = refreshRes.headers.get('set-cookie')?.split(';')[0] || cookieHeader;

  const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
    method: 'POST',
    headers: {
      Cookie: refreshedCookie,
      Authorization: `Bearer ${refreshedJson.accessToken}`,
    },
  });
  if (!logoutRes.ok) {
    throw new Error(`/auth/logout failed with HTTP ${logoutRes.status}`);
  }

  return {
    health: healthJson.status,
    readyStatusCode: readyRes.status,
    readyBody: readyJson,
    entryModesCount: (entryModesJson.items ?? entryModesJson.data ?? []).length,
    staffCategoriesCount: (staffCatsJson.items ?? staffCatsJson.data ?? []).length,
    progressionSettingsOk: true,
    auditLogsCount: (auditJson.items ?? auditJson.data ?? []).length,
    authFlow: 'login->me->refresh->logout passed',
  };
}

async function verifyNeonObjectStorage(): Promise<Record<string, unknown>> {
  const validated = validateEnv({ ...process.env });
  const appConfig = new AppConfigService(new ConfigService(validated));
  if (!appConfig.hasS3Credentials) {
    throw new Error('Neon Object Storage credentials are missing in environment');
  }

  const storage = new S3StorageService(appConfig);
  const bucketHealth = await storage.checkHealth();
  if (!bucketHealth.ok || bucketHealth.mode !== 's3') {
    throw new Error(`S3 HeadBucket failed: ${JSON.stringify(bucketHealth)}`);
  }

  const testKey = `_verify/neon-smoke-${Date.now()}.txt`;
  const testPayload = Buffer.from(`unicross-neon-verify-${Date.now()}`, 'utf8');

  try {
    const putUrl = await storage.createPresignedPutUrl(testKey, 'text/plain', 120);
    const putRes = await fetch(putUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: testPayload,
    });
    if (!putRes.ok) {
      const errBody = await putRes.text();
      throw new Error(`Presigned PUT failed with HTTP ${putRes.status}: ${errBody}`);
    }

    const head = await storage.headObject(testKey);
    if (!head || head.contentLength !== testPayload.length) {
      throw new Error(`Unexpected HeadObject result: ${JSON.stringify(head)}`);
    }

    const getUrl = await storage.createPresignedGetUrl(testKey, 120);
    const getRes = await fetch(getUrl);
    if (!getRes.ok) {
      throw new Error(`Presigned GET failed with HTTP ${getRes.status}`);
    }
    const fetchedBuf = Buffer.from(await getRes.arrayBuffer());
    if (!fetchedBuf.equals(testPayload)) {
      throw new Error('Presigned GET payload mismatch');
    }

    const streamedBuf = await storage.getObjectBuffer(testKey);
    if (!streamedBuf.equals(testPayload)) {
      throw new Error('SDK GetObject stream payload mismatch');
    }

    await storage.deleteObject(testKey);
    const afterDelete = await storage.headObject(testKey);
    if (afterDelete !== null) {
      throw new Error(`Cleanup failed: temporary object ${testKey} still exists`);
    }

    return {
      bucket: appConfig.s3Bucket,
      region: appConfig.s3Region,
      endpointHost: appConfig.s3Endpoint ? new URL(appConfig.s3Endpoint).hostname : null,
      headBucket: bucketHealth,
      presignedPutOk: true,
      presignedGetOk: true,
      sdkStreamReadOk: true,
      objectDeletedAfterTest: true,
    };
  } finally {
    await storage.deleteObject(testKey).catch(() => undefined);
  }
}

async function main(): Promise<void> {
  const baseUrl = (
    process.env.VERIFY_APP_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`
  ).replace(/\/+$/, '');

  const httpProof = await verifyHttpEndpoints(baseUrl);
  let storageProof: Record<string, unknown> | null = null;
  let storageError: string | null = null;

  try {
    storageProof = await verifyNeonObjectStorage();
  } catch (err) {
    storageError =
      err instanceof Error ? `${err.name}: ${err.message || 'unknown error'}` : String(err);
  }

  const allPassed = storageError === null && httpProof.readyStatusCode === 200;

  console.log(
    JSON.stringify(
      {
        neonVerification: allPassed ? 'PASSED' : 'PARTIAL_FAILURE',
        baseUrl,
        postgresAndApp: httpProof,
        objectStorage: storageProof ?? { ok: false, error: storageError },
      },
      null,
      2,
    ),
  );

  if (!allPassed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Neon verification failed:', err);
  process.exit(1);
});
