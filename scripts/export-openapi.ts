import 'dotenv/config';
import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { NestFactory } from '@nestjs/core';
import type * as AppModuleNs from '../src/app.module';
import type * as AppSetupNs from '../src/app.setup';

function ensureExportEnvDefaults(): void {
  const defaults: Record<string, string> = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5433/unicross_mis',
    JWT_ACCESS_SECRET: 'export-openapi-placeholder-access-secret',
    JWT_REFRESH_SECRET: 'export-openapi-placeholder-refresh-secret',
    CODE_HMAC_SECRET: 'export-openapi-placeholder-hmac-secret',
    SWAGGER_ENABLED: 'true',
  };

  for (const [key, value] of Object.entries(defaults)) {
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

async function loadAppModules(): Promise<{
  AppModule: typeof AppModuleNs.AppModule;
  buildSwaggerDocument: typeof AppSetupNs.buildSwaggerDocument;
  configureApp: typeof AppSetupNs.configureApp;
}> {
  if (process.env.JEST_WORKER_ID) {
    const [appModule, appSetup] = await Promise.all([
      import('../src/app.module'),
      import('../src/app.setup'),
    ]);
    return {
      AppModule: appModule.AppModule,
      buildSwaggerDocument: appSetup.buildSwaggerDocument,
      configureApp: appSetup.configureApp,
    };
  }

  const distAppModulePath = path.resolve(__dirname, '../dist/app.module.js');
  const distAppSetupPath = path.resolve(__dirname, '../dist/app.setup.js');
  if (!fs.existsSync(distAppModulePath) || !fs.existsSync(distAppSetupPath)) {
    throw new Error('Compiled dist/ files not found. Run pnpm build or pnpm openapi:export.');
  }

  const [appModule, appSetup] = (await Promise.all([
    import(pathToFileURL(distAppModulePath).href),
    import(pathToFileURL(distAppSetupPath).href),
  ])) as [typeof AppModuleNs, typeof AppSetupNs];

  return {
    AppModule: appModule.AppModule,
    buildSwaggerDocument: appSetup.buildSwaggerDocument,
    configureApp: appSetup.configureApp,
  };
}

export async function exportOpenApiSpec(outputPath?: string): Promise<string> {
  ensureExportEnvDefaults();
  const { AppModule, buildSwaggerDocument, configureApp } = await loadAppModules();

  const app = await NestFactory.create(AppModule, {
    logger: ['error'],
    rawBody: true,
  });

  try {
    configureApp(app, { enableLogger: false });
    const document = buildSwaggerDocument(app);
    const target = outputPath ?? path.resolve(process.cwd(), 'openapi.json');
    fs.writeFileSync(target, JSON.stringify(document, null, 2) + '\n', 'utf8');
    return target;
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  exportOpenApiSpec()
    .then((target) => {
      console.log(`OpenAPI spec written to ${target}`);
    })
    .catch((err) => {
      console.error('Failed to export OpenAPI spec:', err);
      process.exit(1);
    });
}
