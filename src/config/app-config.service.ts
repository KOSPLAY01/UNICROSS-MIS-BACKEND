import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables } from './env.validation';

@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {}

  get nodeEnv(): 'development' | 'test' | 'production' {
    return this.config.get('NODE_ENV', { infer: true });
  }

  get isProduction(): boolean {
    return this.nodeEnv === 'production';
  }

  get port(): number {
    return this.config.get('PORT', { infer: true });
  }

  get logLevel(): string {
    return this.config.get('LOG_LEVEL', { infer: true });
  }

  get appBaseUrl(): string {
    return this.config.get('APP_BASE_URL', { infer: true }).replace(/\/+$/, '');
  }

  get verifyBaseUrl(): string {
    return this.config.get('VERIFY_BASE_URL', { infer: true }).replace(/\/+$/, '');
  }

  get databaseUrl(): string {
    return this.config.get('DATABASE_URL', { infer: true });
  }

  get directDatabaseUrl(): string {
    return (
      this.config.get('DATABASE_URL_UNPOOLED', { infer: true }) ||
      this.config.get('DIRECT_URL', { infer: true }) ||
      this.databaseUrl
    );
  }

  get neonBranch(): string | undefined {
    return this.config.get('NEON_BRANCH', { infer: true });
  }

  get neonBranchId(): string | undefined {
    return this.config.get('NEON_BRANCH_ID', { infer: true });
  }

  get jwtAccessSecret(): string {
    return this.config.get('JWT_ACCESS_SECRET', { infer: true });
  }

  get jwtAccessTtl(): string {
    return this.config.get('JWT_ACCESS_TTL', { infer: true });
  }

  get jwtRefreshSecret(): string {
    return this.config.get('JWT_REFRESH_SECRET', { infer: true });
  }

  get jwtRefreshTtlDays(): number {
    return this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true });
  }

  get codeHmacSecret(): string {
    return this.config.get('CODE_HMAC_SECRET', { infer: true });
  }

  get cookieDomain(): string | undefined {
    return this.config.get('COOKIE_DOMAIN', { infer: true });
  }

  get cookieSameSite(): 'lax' | 'strict' | 'none' {
    return this.config.get('COOKIE_SAME_SITE', { infer: true });
  }

  get cookieSecure(): boolean {
    return this.config.get('COOKIE_SECURE', { infer: true });
  }

  get corsOrigins(): string[] {
    return this.config
      .get('CORS_ORIGINS', { infer: true })
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
  }

  get swaggerEnabled(): boolean {
    return this.config.get('SWAGGER_ENABLED', { infer: true });
  }

  get swaggerPublic(): boolean {
    return this.config.get('SWAGGER_PUBLIC', { infer: true });
  }

  get swaggerUser(): string | undefined {
    return this.config.get('SWAGGER_USER', { infer: true });
  }

  get swaggerPassword(): string | undefined {
    return this.config.get('SWAGGER_PASSWORD', { infer: true });
  }

  get s3Endpoint(): string | undefined {
    return (
      this.config.get('S3_ENDPOINT', { infer: true }) ||
      this.config.get('AWS_ENDPOINT_URL_S3', { infer: true })
    );
  }

  get s3Region(): string {
    return (
      this.config.get('S3_REGION', { infer: true }) ||
      this.config.get('AWS_REGION', { infer: true }) ||
      'us-east-1'
    );
  }

  get s3Bucket(): string {
    const explicitBucket = this.config.get('S3_BUCKET', { infer: true });
    if (explicitBucket) {
      return explicitBucket;
    }
    return this.config.get('AWS_ENDPOINT_URL_S3', { infer: true }) ? 'uploads' : 'unicross-mis';
  }

  get s3AccessKeyId(): string | undefined {
    return (
      this.config.get('S3_ACCESS_KEY_ID', { infer: true }) ||
      this.config.get('AWS_ACCESS_KEY_ID', { infer: true })
    );
  }

  get s3SecretAccessKey(): string | undefined {
    return (
      this.config.get('S3_SECRET_ACCESS_KEY', { infer: true }) ||
      this.config.get('AWS_SECRET_ACCESS_KEY', { infer: true })
    );
  }

  get s3ForcePathStyle(): boolean {
    if (
      this.config.get('AWS_ENDPOINT_URL_S3', { infer: true }) &&
      !this.config.get('S3_ENDPOINT', { infer: true })
    ) {
      return true;
    }
    return this.config.get('S3_FORCE_PATH_STYLE', { infer: true });
  }

  get hasS3Credentials(): boolean {
    return Boolean(this.s3AccessKeyId && this.s3SecretAccessKey && this.s3Bucket);
  }

  get jobPollIntervalMs(): number {
    return this.config.get('JOB_POLL_INTERVAL_MS', { infer: true });
  }

  get jobStaleLockMs(): number {
    return this.config.get('JOB_STALE_LOCK_MS', { infer: true });
  }

  get jobChunkMs(): number {
    return this.config.get('JOB_CHUNK_MS', { infer: true });
  }

  get jobMaxAttempts(): number {
    return this.config.get('JOB_MAX_ATTEMPTS', { infer: true });
  }

  get qstashToken(): string | undefined {
    return this.config.get('QSTASH_TOKEN', { infer: true });
  }

  get qstashCurrentSigningKey(): string | undefined {
    return this.config.get('QSTASH_CURRENT_SIGNING_KEY', { infer: true });
  }

  get qstashNextSigningKey(): string | undefined {
    return this.config.get('QSTASH_NEXT_SIGNING_KEY', { infer: true });
  }

  get hasQstashSigningKeys(): boolean {
    return Boolean(this.qstashCurrentSigningKey && this.qstashNextSigningKey);
  }

  get throttleLoginLimit(): number {
    return this.config.get('THROTTLE_LOGIN_LIMIT', { infer: true });
  }

  get throttleLoginTtlMs(): number {
    return this.config.get('THROTTLE_LOGIN_TTL_MS', { infer: true });
  }

  get throttleAuthSensitiveLimit(): number {
    return this.config.get('THROTTLE_AUTH_SENSITIVE_LIMIT', { infer: true });
  }

  get throttleAuthSensitiveTtlMs(): number {
    return this.config.get('THROTTLE_AUTH_SENSITIVE_TTL_MS', { infer: true });
  }

  get throttleIdCheckLimit(): number {
    return this.config.get('THROTTLE_ID_CHECK_LIMIT', { infer: true });
  }

  get throttleIdCheckTtlMs(): number {
    return this.config.get('THROTTLE_ID_CHECK_TTL_MS', { infer: true });
  }

  get photoSignedUrlTtlSeconds(): number {
    return this.config.get('PHOTO_SIGNED_URL_TTL_SECONDS', { infer: true });
  }

  get verifyPhotoSignedUrlTtlSeconds(): number {
    return this.config.get('VERIFY_PHOTO_SIGNED_URL_TTL_SECONDS', { infer: true });
  }

  get downloadSignedUrlTtlSeconds(): number {
    return this.config.get('DOWNLOAD_SIGNED_URL_TTL_SECONDS', { infer: true });
  }

  get throttleVerifyLimit(): number {
    return this.config.get('THROTTLE_VERIFY_LIMIT', { infer: true });
  }

  get throttleVerifyTtlMs(): number {
    return this.config.get('THROTTLE_VERIFY_TTL_MS', { infer: true });
  }

  get cardBackAddress(): string {
    return this.config.get('CARD_BACK_ADDRESS', { infer: true });
  }

  get cardBackReturnText(): string {
    return this.config.get('CARD_BACK_RETURN_TEXT', { infer: true });
  }
}
