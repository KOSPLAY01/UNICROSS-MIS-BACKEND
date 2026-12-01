import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RateLimit } from '../common/decorators/rate-limit.decorator';
import { Public } from '../common/decorators/roles.decorator';
import { ApiRoleOperation, ApiStandardErrors } from '../common/decorators/swagger.decorators';
import { AppConfigService } from '../config/app-config.service';
import { AuthService, REFRESH_COOKIE_NAME } from './auth.service';
import {
  AuthMeResponseDto,
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  LoginResponseDto,
  MessageResponseDto,
  RefreshResponseDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: AppConfigService,
  ) {}

  @Post('register')
  @Public()
  @RateLimit('sensitive')
  @ApiRoleOperation({
    summary: 'Register a new student or staff account',
    role: 'Public',
  })
  @ApiCreatedResponse({ type: MessageResponseDto })
  @ApiStandardErrors({ includePublic: true })
  register(@Body() dto: RegisterDto): Promise<MessageResponseDto> {
    return this.authService.register(dto);
  }

  @Post('verify-email')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit('sensitive')
  @ApiRoleOperation({
    summary: 'Verify email address using the 6-digit email code',
    role: 'Public',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiStandardErrors({ includePublic: true })
  verifyEmail(@Body() dto: VerifyEmailDto): Promise<MessageResponseDto> {
    return this.authService.verifyEmail(dto);
  }

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit('login')
  @ApiRoleOperation({
    summary: 'Log in with email and password',
    role: 'Public',
  })
  @ApiOkResponse({ type: LoginResponseDto })
  @ApiStandardErrors({ includePublic: true })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponseDto> {
    const { response, refreshToken } = await this.authService.login(dto, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    this.setRefreshCookie(res, refreshToken);
    return response;
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit('login')
  @ApiCookieAuth(REFRESH_COOKIE_NAME)
  @ApiRoleOperation({
    summary: 'Rotate refresh cookie and issue a fresh access token',
    role: 'Public',
    description:
      'Requires refresh_token httpOnly cookie; re-using a rotated token revokes the session chain.',
  })
  @ApiOkResponse({ type: RefreshResponseDto })
  @ApiStandardErrors()
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RefreshResponseDto> {
    const rawCookie = (req.cookies as Record<string, string | undefined> | undefined)?.[
      REFRESH_COOKIE_NAME
    ];
    try {
      const { response, refreshToken } = await this.authService.refresh(rawCookie, {
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });
      this.setRefreshCookie(res, refreshToken);
      return response;
    } catch (err) {
      this.clearRefreshCookie(res);
      throw err;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Log out and revoke active refresh token family',
    role: 'Any',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiStandardErrors()
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MessageResponseDto> {
    const rawCookie = (req.cookies as Record<string, string | undefined> | undefined)?.[
      REFRESH_COOKIE_NAME
    ];
    const result = await this.authService.logout(user.id, rawCookie);
    this.clearRefreshCookie(res);
    return result;
  }

  @Post('forgot-password')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit('sensitive')
  @ApiRoleOperation({
    summary: 'Request a password reset code via email',
    role: 'Public',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiStandardErrors({ includePublic: true })
  forgotPassword(@Body() dto: ForgotPasswordDto): Promise<MessageResponseDto> {
    return this.authService.forgotPassword(dto);
  }

  @Post('reset-password')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit('sensitive')
  @ApiRoleOperation({
    summary: 'Reset password using an emailed reset code',
    role: 'Public',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiStandardErrors({ includePublic: true })
  resetPassword(@Body() dto: ResetPasswordDto): Promise<MessageResponseDto> {
    return this.authService.resetPassword(dto);
  }

  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Change current password while authenticated',
    role: 'Any',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiStandardErrors()
  changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ): Promise<MessageResponseDto> {
    return this.authService.changePassword(user.id, dto);
  }

  @Get('me')
  @ApiRoleOperation({
    summary: 'Get authenticated user profile summary and linked record status',
    role: 'Any',
  })
  @ApiOkResponse({ type: AuthMeResponseDto })
  @ApiStandardErrors()
  getMe(@CurrentUser() user: AuthenticatedUser): Promise<AuthMeResponseDto> {
    return this.authService.getMe(user.id);
  }

  private setRefreshCookie(res: Response, token: string): void {
    res.cookie(REFRESH_COOKIE_NAME, token, {
      httpOnly: true,
      secure: this.config.cookieSecure,
      sameSite: this.config.cookieSameSite,
      domain: this.config.cookieDomain,
      path: '/api/v1/auth',
      maxAge: this.config.jwtRefreshTtlDays * 24 * 60 * 60 * 1000,
    });
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure: this.config.cookieSecure,
      sameSite: this.config.cookieSameSite,
      domain: this.config.cookieDomain,
      path: '/api/v1/auth',
    });
  }
}
