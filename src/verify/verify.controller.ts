import { Controller, Get, Header, Param } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RateLimit } from '../common/decorators/rate-limit.decorator';
import { Public } from '../common/decorators/roles.decorator';
import { ApiRoleOperation, ApiStandardErrors } from '../common/decorators/swagger.decorators';
import { VerifyResponseDto } from './dto/verify.dto';
import { VerifyService } from './verify.service';

@ApiTags('Verify')
@Controller('verify')
export class VerifyController {
  constructor(private readonly verifyService: VerifyService) {}

  @Get(':token')
  @Public()
  @RateLimit('verify')
  @Header('Cache-Control', 'no-store, no-cache, must-revalidate, private')
  @Header('Pragma', 'no-cache')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @ApiRoleOperation({
    summary: 'Public QR ID card verification endpoint (never cached, rate-limited)',
    role: 'Public',
  })
  @ApiOkResponse({ type: VerifyResponseDto })
  @ApiStandardErrors({ includePublic: true })
  verify(@Param('token') token: string): Promise<VerifyResponseDto> {
    return this.verifyService.verifyToken(token);
  }
}
