import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { RATE_LIMIT_BUCKET_KEY, RateLimitBucket } from '../decorators/rate-limit.decorator';

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override shouldSkip(context: ExecutionContext): Promise<boolean> {
    const bucket = this.reflector.getAllAndOverride<RateLimitBucket>(RATE_LIMIT_BUCKET_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    return Promise.resolve(!bucket);
  }
}
