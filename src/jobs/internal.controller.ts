import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Receiver } from '@upstash/qstash';
import { Request } from 'express';
import { Public } from '../common/decorators/roles.decorator';
import { AppConfigService } from '../config/app-config.service';
import { ProgressionTrigger } from '../generated/prisma/client';
import { ProgressionSchedulerService } from './progression-scheduler.service';

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

@ApiExcludeController()
@SkipThrottle()
@Controller('internal')
export class InternalController {
  constructor(
    private readonly config: AppConfigService,
    private readonly progressionScheduler: ProgressionSchedulerService,
  ) {}

  @Post('progression/nightly')
  @Public()
  @HttpCode(HttpStatus.OK)
  async triggerNightlyProgression(
    @Headers('upstash-signature') signature: string | undefined,
    @Req() req: RawBodyRequest,
  ) {
    if (!this.config.hasQstashSigningKeys) {
      throw new ServiceUnavailableException(
        'QStash endpoint is disabled because signing keys are not configured',
      );
    }

    if (!signature) {
      throw new UnauthorizedException('Missing Upstash-Signature header');
    }

    const receiver = new Receiver({
      currentSigningKey: this.config.qstashCurrentSigningKey,
      nextSigningKey: this.config.qstashNextSigningKey,
      devMode: false,
    });

    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : '';
    const destinationUrl = `${this.config.appBaseUrl}/api/v1/internal/progression/nightly`;

    try {
      await receiver.verify({
        signature,
        body: rawBody,
        url: destinationUrl,
      });
    } catch {
      throw new UnauthorizedException('Invalid QStash signature');
    }

    return this.progressionScheduler.triggerNightlyProgression(ProgressionTrigger.SCHEDULE);
  }
}
