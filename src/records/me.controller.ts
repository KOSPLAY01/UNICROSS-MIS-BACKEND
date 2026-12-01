import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { MessageResponseDto } from '../auth/dto/auth.dto';
import { AuthenticatedUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RateLimit } from '../common/decorators/rate-limit.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ApiRoleOperation, ApiStandardErrors } from '../common/decorators/swagger.decorators';
import { Role } from '../generated/prisma/client';
import { VirtualIdCardDto } from '../id-cards/dto/id-cards.dto';
import { IdCardsService } from '../id-cards/id-cards.service';
import { UpdateMyContactDto, UpdateMyProfileDto } from './dto/profile-inputs.dto';
import {
  ClaimRequestDto,
  ClaimVerifyDto,
  MyProfileResponseDto,
  PhotoConfirmDto,
  PhotoConfirmResponseDto,
  PhotoUploadUrlDto,
  PhotoUploadUrlResponseDto,
} from './dto/records-actions.dto';
import { MeService } from './me.service';

@ApiTags('Me')
@Controller('me')
@Roles(Role.STUDENT, Role.STAFF)
export class MeController {
  constructor(
    private readonly meService: MeService,
    private readonly idCardsService: IdCardsService,
  ) {}

  @Get('id-card')
  @SkipThrottle()
  @ApiRoleOperation({
    summary:
      'Get virtual ID card data and SVG QR for the logged-in APPROVED user (no PDF/download)',
    role: 'Me',
  })
  @ApiOkResponse({ type: VirtualIdCardDto })
  @ApiStandardErrors()
  getVirtualCard(@CurrentUser() user: AuthenticatedUser): Promise<VirtualIdCardDto> {
    return this.idCardsService.getMyVirtualCard(user);
  }

  @Get('profile')
  @SkipThrottle()
  @ApiRoleOperation({
    summary: 'Get the logged-in student or staff record and status',
    role: 'Me',
  })
  @ApiOkResponse({ type: MyProfileResponseDto })
  @ApiStandardErrors()
  getProfile(@CurrentUser() user: AuthenticatedUser): Promise<MyProfileResponseDto> {
    return this.meService.getMyProfile(user);
  }

  @Put('profile')
  @SkipThrottle()
  @ApiRoleOperation({
    summary: 'Save draft student or staff profile fields',
    role: 'Me',
    description:
      'Allows partial saves while DRAFT or RETURNED; validates any provided fields and replaces guardians or qualifications as a set.',
  })
  @ApiOkResponse({ type: MyProfileResponseDto })
  @ApiStandardErrors()
  saveDraft(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateMyProfileDto,
  ): Promise<MyProfileResponseDto> {
    return this.meService.saveDraft(user, dto);
  }

  @Post('profile/submit')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Validate and submit student or staff profile for approval',
    role: 'Me',
  })
  @ApiOkResponse({ type: MyProfileResponseDto })
  @ApiStandardErrors()
  submit(@CurrentUser() user: AuthenticatedUser): Promise<MyProfileResponseDto> {
    return this.meService.submitProfile(user);
  }

  @Patch('contact')
  @SkipThrottle()
  @ApiRoleOperation({
    summary: 'Update contact phone and/or address after approval',
    role: 'Me',
  })
  @ApiOkResponse({ type: MyProfileResponseDto })
  @ApiStandardErrors()
  updateContact(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateMyContactDto,
  ): Promise<MyProfileResponseDto> {
    return this.meService.updateContact(user, dto);
  }

  @Post('photo/upload-url')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Request a presigned upload URL for passport photo',
    role: 'Me',
  })
  @ApiOkResponse({ type: PhotoUploadUrlResponseDto })
  @ApiStandardErrors()
  issuePhotoUploadUrl(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PhotoUploadUrlDto,
  ): Promise<PhotoUploadUrlResponseDto> {
    return this.meService.issuePhotoUploadUrl(user, dto);
  }

  @Post('photo/confirm')
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  @ApiRoleOperation({
    summary: 'Confirm and process uploaded passport photo',
    role: 'Me',
  })
  @ApiOkResponse({ type: PhotoConfirmResponseDto })
  @ApiStandardErrors()
  confirmPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PhotoConfirmDto,
  ): Promise<PhotoConfirmResponseDto> {
    return this.meService.confirmPhotoUpload(user, dto);
  }

  @Delete('photo')
  @SkipThrottle()
  @ApiRoleOperation({
    summary: 'Delete passport photo while record is DRAFT or RETURNED',
    role: 'Me',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiStandardErrors()
  deletePhoto(@CurrentUser() user: AuthenticatedUser): Promise<MessageResponseDto> {
    return this.meService.deletePhoto(user);
  }

  @Post('claim')
  @HttpCode(HttpStatus.OK)
  @RateLimit('idCheck')
  @ApiRoleOperation({
    summary: 'Request verification code to claim an imported record',
    role: 'Me',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiStandardErrors()
  claim(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ClaimRequestDto,
  ): Promise<MessageResponseDto> {
    return this.meService.requestClaim(user, dto.idNumber);
  }

  @Post('claim/verify')
  @HttpCode(HttpStatus.OK)
  @RateLimit('idCheck')
  @ApiRoleOperation({
    summary: 'Verify claim code and link imported record to current user',
    role: 'Me',
  })
  @ApiOkResponse({ type: MyProfileResponseDto })
  @ApiStandardErrors()
  verifyClaim(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ClaimVerifyDto,
  ): Promise<MyProfileResponseDto> {
    return this.meService.verifyClaim(user, dto);
  }
}
