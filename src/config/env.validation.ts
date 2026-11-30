import { Transform, plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

const emptyToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const parseBoolean = ({
  value,
  obj,
  key,
}: {
  value: unknown;
  obj?: Record<string, unknown>;
  key?: string;
}) => {
  const raw = obj && key && key in obj ? obj[key] : value;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0' || normalized === '') return false;
  }
  return value;
};

const parseInteger =
  (defaultValue: number) =>
  ({ value, obj, key }: { value: unknown; obj?: Record<string, unknown>; key?: string }) => {
    const raw = obj && key && key in obj ? obj[key] : value;
    if (raw === undefined || raw === null) return defaultValue;
    if (typeof raw === 'number') return raw;
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed === '') return defaultValue;
      return Number(trimmed);
    }
    return value;
  };

export class EnvironmentVariables {
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: 'development' | 'test' | 'production' = 'development';

  @Transform(parseInteger(3000))
  @IsInt()
  @Min(0)
  PORT: number = 3000;

  @IsString()
  LOG_LEVEL: string = 'info';

  @IsString()
  @MinLength(1)
  APP_BASE_URL: string = 'http://localhost:3000';

  @IsString()
  @MinLength(1)
  VERIFY_BASE_URL: string = 'http://localhost:3000/api/v1/verify';

  @IsString()
  @MinLength(1)
  DATABASE_URL!: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  DIRECT_URL?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  DATABASE_URL_UNPOOLED?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  NEON_BRANCH?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  NEON_BRANCH_ID?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  NEON_FUNCTION_HOST_SUFFIX?: string;

  @IsString()
  @MinLength(16)
  JWT_ACCESS_SECRET!: string;

  @IsString()
  @MinLength(2)
  JWT_ACCESS_TTL: string = '15m';

  @IsString()
  @MinLength(16)
  JWT_REFRESH_SECRET!: string;

  @Transform(parseInteger(7))
  @IsInt()
  @Min(1)
  JWT_REFRESH_TTL_DAYS: number = 7;

  @IsString()
  @MinLength(16)
  CODE_HMAC_SECRET!: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  COOKIE_DOMAIN?: string;

  @IsIn(['lax', 'strict', 'none'])
  COOKIE_SAME_SITE: 'lax' | 'strict' | 'none' = 'lax';

  @Transform(parseBoolean)
  @IsBoolean()
  COOKIE_SECURE: boolean = false;

  @IsString()
  CORS_ORIGINS: string = 'http://localhost:3001';

  @Transform(parseBoolean)
  @IsBoolean()
  SWAGGER_ENABLED: boolean = true;

  @Transform(parseBoolean)
  @IsBoolean()
  SWAGGER_PUBLIC: boolean = false;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  SWAGGER_USER?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  SWAGGER_PASSWORD?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsEmail()
  SEED_ADMIN_EMAIL?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  SEED_ADMIN_PASSWORD?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  S3_ENDPOINT?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  S3_REGION?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  S3_BUCKET?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  S3_ACCESS_KEY_ID?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  S3_SECRET_ACCESS_KEY?: string;

  @Transform(parseBoolean)
  @IsBoolean()
  S3_FORCE_PATH_STYLE: boolean = true;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  AWS_ENDPOINT_URL_S3?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  AWS_REGION?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  AWS_ACCESS_KEY_ID?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  AWS_SECRET_ACCESS_KEY?: string;

  @Transform(parseInteger(300))
  @IsInt()
  @Min(30)
  PHOTO_SIGNED_URL_TTL_SECONDS: number = 300;

  @Transform(parseInteger(120))
  @IsInt()
  @Min(30)
  VERIFY_PHOTO_SIGNED_URL_TTL_SECONDS: number = 120;

  @Transform(parseInteger(900))
  @IsInt()
  @Min(60)
  DOWNLOAD_SIGNED_URL_TTL_SECONDS: number = 900;

  @Transform(parseInteger(3000))
  @IsInt()
  @Min(50)
  JOB_POLL_INTERVAL_MS: number = 3000;

  @Transform(parseInteger(120000))
  @IsInt()
  @Min(100)
  JOB_STALE_LOCK_MS: number = 120000;

  @Transform(parseInteger(15000))
  @IsInt()
  @Min(500)
  JOB_CHUNK_MS: number = 15000;

  @Transform(parseInteger(3))
  @IsInt()
  @Min(1)
  JOB_MAX_ATTEMPTS: number = 3;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  QSTASH_TOKEN?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  QSTASH_CURRENT_SIGNING_KEY?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  QSTASH_NEXT_SIGNING_KEY?: string;

  @Transform(parseInteger(10))
  @IsInt()
  @Min(1)
  THROTTLE_LOGIN_LIMIT: number = 10;

  @Transform(parseInteger(60000))
  @IsInt()
  @Min(100)
  THROTTLE_LOGIN_TTL_MS: number = 60000;

  @Transform(parseInteger(5))
  @IsInt()
  @Min(1)
  THROTTLE_AUTH_SENSITIVE_LIMIT: number = 5;

  @Transform(parseInteger(900000))
  @IsInt()
  @Min(100)
  THROTTLE_AUTH_SENSITIVE_TTL_MS: number = 900000;

  @Transform(parseInteger(15))
  @IsInt()
  @Min(1)
  THROTTLE_ID_CHECK_LIMIT: number = 15;

  @Transform(parseInteger(60000))
  @IsInt()
  @Min(100)
  THROTTLE_ID_CHECK_TTL_MS: number = 60000;

  @Transform(parseInteger(30))
  @IsInt()
  @Min(1)
  THROTTLE_VERIFY_LIMIT: number = 30;

  @Transform(parseInteger(60000))
  @IsInt()
  @Min(100)
  THROTTLE_VERIFY_TTL_MS: number = 60000;

  @IsString()
  CARD_BACK_ADDRESS: string =
    'University of Cross River State, Ekpo Abasi Street, PMB 1123, Calabar, Nigeria';

  @IsString()
  CARD_BACK_RETURN_TEXT: string =
    'If found, please return to the Office of the Registrar, University of Cross River State (UNICROSS).';
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    const details = errors
      .map((err) => `${err.property}: ${Object.values(err.constraints ?? {}).join(', ')}`)
      .join('; ');
    throw new Error(`Environment validation failed: ${details}`);
  }

  if (
    validatedConfig.NODE_ENV === 'production' &&
    validatedConfig.SWAGGER_ENABLED &&
    !validatedConfig.SWAGGER_PUBLIC &&
    (!validatedConfig.SWAGGER_USER || !validatedConfig.SWAGGER_PASSWORD)
  ) {
    throw new Error(
      'SWAGGER_USER and SWAGGER_PASSWORD are required when SWAGGER_ENABLED=true and SWAGGER_PUBLIC=false in production',
    );
  }

  return validatedConfig;
}
