import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { RateLimit } from '../common/decorators/rate-limit.decorator';
import { Public } from '../common/decorators/roles.decorator';
import { ApiRoleOperation, ApiStandardErrors } from '../common/decorators/swagger.decorators';
import { ErrorResponseDto } from '../common/dto/error-response.dto';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { HealthLivenessDto, HealthReadinessDto } from './dto/health-response.dto';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  @Get()
  @Public()
  @SkipThrottle()
  @ApiRoleOperation({
    summary: 'Liveness check without database access',
    role: 'Public',
    description:
      'Fast liveness probe for Render health checks and keep-awake pings. Never touches Postgres.',
  })
  @ApiOkResponse({ type: HealthLivenessDto })
  @ApiStandardErrors({ includePublic: true })
  liveness(): HealthLivenessDto {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @Public()
  @RateLimit('verify')
  @ApiRoleOperation({
    summary: 'Readiness check for database and object storage',
    role: 'Public',
  })
  @ApiOkResponse({ type: HealthReadinessDto })
  @ApiServiceUnavailableResponse({ type: ErrorResponseDto, description: 'Service Unavailable' })
  @ApiStandardErrors({ includePublic: true })
  async readiness(): Promise<HealthReadinessDto> {
    let dbUp = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      dbUp = true;
    } catch {
      dbUp = false;
    }

    const storageStatus = await this.storage.checkHealth();

    if (!dbUp || !storageStatus.ok) {
      throw new ServiceUnavailableException({
        message: 'Service is not ready',
        details: {
          database: dbUp ? 'up' : 'down',
          storage: storageStatus,
        },
      });
    }

    return {
      status: 'ready',
      database: 'up',
      storage: storageStatus,
    };
  }
}
