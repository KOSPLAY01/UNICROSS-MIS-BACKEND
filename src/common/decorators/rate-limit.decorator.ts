import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_BUCKET_KEY = 'rateLimitBucket';
export type RateLimitBucket = 'login' | 'sensitive' | 'idCheck' | 'verify';

export const RateLimit = (bucket: RateLimitBucket) => SetMetadata(RATE_LIMIT_BUCKET_KEY, bucket);
