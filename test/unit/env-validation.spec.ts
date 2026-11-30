import { ConfigService } from '@nestjs/config';
import { AppConfigService } from '../../src/config/app-config.service';
import { validateEnv } from '../../src/config/env.validation';

describe('Environment Validation', () => {
  const validBase: Record<string, unknown> = {
    NODE_ENV: 'development',
    PORT: '3000',
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5433/unicross_mis',
    JWT_ACCESS_SECRET: 'access-secret-1234567890',
    JWT_REFRESH_SECRET: 'refresh-secret-1234567890',
    CODE_HMAC_SECRET: 'hmac-secret-1234567890',
  };

  it('validates and coerces a complete environment map', () => {
    const res = validateEnv(validBase);
    expect(res.PORT).toBe(3000);
    expect(res.SWAGGER_ENABLED).toBe(true);
    expect(res.COOKIE_SECURE).toBe(false);
  });

  it('rejects missing DATABASE_URL or short secrets', () => {
    expect(() => validateEnv({ ...validBase, DATABASE_URL: '' })).toThrow(
      /Environment validation failed/,
    );
    expect(() => validateEnv({ ...validBase, JWT_ACCESS_SECRET: 'short' })).toThrow(
      /Environment validation failed/,
    );
  });

  it('requires SWAGGER_USER and SWAGGER_PASSWORD in production when SWAGGER_PUBLIC=false', () => {
    expect(() =>
      validateEnv({
        ...validBase,
        NODE_ENV: 'production',
        SWAGGER_ENABLED: 'true',
        SWAGGER_PUBLIC: 'false',
      }),
    ).toThrow(/SWAGGER_USER and SWAGGER_PASSWORD are required/);

    const allowedPublic = validateEnv({
      ...validBase,
      NODE_ENV: 'production',
      SWAGGER_ENABLED: 'true',
      SWAGGER_PUBLIC: 'true',
    });
    expect(allowedPublic.SWAGGER_PUBLIC).toBe(true);
  });

  it('wires Neon Postgres unpooled URL and Neon Object Storage AWS_* variables cleanly', () => {
    const validated = validateEnv({
      ...validBase,
      DATABASE_URL_UNPOOLED: 'postgresql://user:pass@ep-demo.eu-central-1.aws.neon.tech/neondb',
      NEON_BRANCH: 'production',
      NEON_BRANCH_ID: 'br-demo-123',
      AWS_ENDPOINT_URL_S3: 'https://br-demo-123.storage.c-9.eu-central-1.aws.neon.tech',
      AWS_REGION: 'eu-central-1',
      AWS_ACCESS_KEY_ID: 'neon-key-id',
      AWS_SECRET_ACCESS_KEY: 'neon-secret-key',
      S3_FORCE_PATH_STYLE: 'false',
    });

    const appConfig = new AppConfigService(new ConfigService(validated));
    expect(appConfig.directDatabaseUrl).toBe(
      'postgresql://user:pass@ep-demo.eu-central-1.aws.neon.tech/neondb',
    );
    expect(appConfig.neonBranch).toBe('production');
    expect(appConfig.neonBranchId).toBe('br-demo-123');
    expect(appConfig.hasS3Credentials).toBe(true);
    expect(appConfig.s3Endpoint).toBe('https://br-demo-123.storage.c-9.eu-central-1.aws.neon.tech');
    expect(appConfig.s3Region).toBe('eu-central-1');
    expect(appConfig.s3Bucket).toBe('uploads');
    expect(appConfig.s3AccessKeyId).toBe('neon-key-id');
    expect(appConfig.s3SecretAccessKey).toBe('neon-secret-key');
    expect(appConfig.s3ForcePathStyle).toBe(true);
  });
});
