import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { exportOpenApiSpec } from '../../scripts/export-openapi';
import { buildSwaggerDocument } from '../../src/app.setup';
import { createTestApp, TestAppContext } from './test-app.helper';

describe('Swagger & OpenAPI (e2e)', () => {
  let ctx: TestAppContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('documents every non-internal route with tag, summary, role note, and standard errors', () => {
    const doc = buildSwaggerDocument(ctx.app);
    const paths = Object.entries(doc.paths);
    expect(paths.length).toBeGreaterThan(0);

    for (const [routePath, pathItem] of paths) {
      expect(routePath).not.toContain('/internal/');

      const methods = ['get', 'post', 'put', 'patch', 'delete'] as const;
      for (const method of methods) {
        const op = pathItem[method];
        if (!op) continue;

        expect(op.tags?.length).toBeGreaterThan(0);
        expect(op.summary && op.summary.trim().length > 0).toBe(true);
        expect(op.description).toMatch(/Access:\s*(Public|Me|Admin|Any)/);
        expect(op.responses).toBeDefined();
        expect(op.responses['400']).toBeDefined();
        expect(op.responses['404']).toBeDefined();
        expect(op.responses['409']).toBeDefined();
        expect(op.responses['429']).toBeDefined();

        const isPublic = op.description?.includes('Access: Public');
        if (!isPublic) {
          expect(op.responses['401']).toBeDefined();
          expect(op.responses['403']).toBeDefined();
        }
      }
    }
  });

  it('serves Swagger UI and OpenAPI JSON cleanly', async () => {
    const server = ctx.server;
    const docsRes = await request(server).get('/api/docs').redirects(1).expect(200);
    expect(docsRes.text).toContain('Swagger UI');

    const jsonRes = await request(server).get('/api/docs-json').expect(200);
    expect((jsonRes.body as { openapi: string }).openapi).toMatch(/^3\./);
  });

  it('exports a valid openapi.json via pnpm openapi:export', async () => {
    const tmpFile = path.join(os.tmpdir(), `unicross-openapi-${Date.now()}.json`);
    try {
      await exportOpenApiSpec(tmpFile);
      const parsed = JSON.parse(fs.readFileSync(tmpFile, 'utf8')) as {
        openapi: string;
        paths: Record<string, unknown>;
      };
      expect(parsed.openapi).toMatch(/^3\./);
      expect(Object.keys(parsed.paths)).toContain('/api/v1/auth/login');
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });

  it('protects /api/docs and /api/docs-json with basic auth in production', async () => {
    const prodCtx = await createTestApp({
      envOverrides: {
        NODE_ENV: 'production',
        SWAGGER_ENABLED: 'true',
        SWAGGER_PUBLIC: 'false',
        SWAGGER_USER: 'docs-user',
        SWAGGER_PASSWORD: 'docs-secret-password',
      },
    });

    try {
      const server = prodCtx.server;
      await request(server).get('/api/docs').expect(401);
      await request(server).get('/api/docs-json').expect(401);

      const authHeader = `Basic ${Buffer.from('docs-user:docs-secret-password').toString('base64')}`;
      await request(server).get('/api/docs-json').set('Authorization', authHeader).expect(200);
    } finally {
      await prodCtx.close();
    }
  });
});
