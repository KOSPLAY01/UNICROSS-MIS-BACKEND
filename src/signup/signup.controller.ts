import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Response } from 'express';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RateLimit } from '../common/decorators/rate-limit.decorator';
import { Public, Roles } from '../common/decorators/roles.decorator';
import { ApiRoleOperation, ApiStandardErrors } from '../common/decorators/swagger.decorators';
import { Role } from '../generated/prisma/client';
import { CheckIdQueryDto, CheckIdResponseDto, SignupOptionsResponseDto } from './dto/signup.dto';
import { SignupService } from './signup.service';

@ApiTags('Signup')
@Controller('signup')
export class SignupController {
  constructor(private readonly signupService: SignupService) {}

  @Get('options')
  @Roles(Role.STUDENT, Role.STAFF)
  @SkipThrottle()
  @ApiRoleOperation({
    summary: 'Get filtered sign-up dropdown options for caller role',
    role: 'Me',
    description:
      'Returns active reference lists, dependent hierarchies, states/LGAs, and enum lists filtered for STUDENT or STAFF.',
  })
  @ApiOkResponse({ type: SignupOptionsResponseDto })
  @ApiStandardErrors()
  async getOptions(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SignupOptionsResponseDto> {
    res.setHeader('Cache-Control', 'private, max-age=300');
    return this.signupService.getOptions(user.role);
  }

  @Get('check-id')
  @Public()
  @RateLimit('idCheck')
  @ApiRoleOperation({
    summary: 'Check whether a matric, JAMB, or computer number is free, taken, or claimable',
    role: 'Public',
  })
  @ApiOkResponse({ type: CheckIdResponseDto })
  @ApiStandardErrors({ includePublic: true })
  checkId(@Query() query: CheckIdQueryDto): Promise<CheckIdResponseDto> {
    return this.signupService.checkId(query.type, query.value);
  }
}
