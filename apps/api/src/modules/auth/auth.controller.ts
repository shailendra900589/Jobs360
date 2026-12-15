import { Body, Controller, Get, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response, Request } from 'express';
import { AuthService } from './auth.service';
import { AuthGuard, AuthUser, CurrentUser } from '../../common/auth.guard';

@ApiTags('Auth & Account')
@Controller()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('auth/otp/start')
  startOtp(@Body() body: { type: 'PHONE' | 'EMAIL'; value: string }) {
    return this.authService.startOtp(body);
  }

  @Post('auth/otp/verify')
  async verifyOtp(
    @Body()
    body: {
      challenge_id?: string;
      type?: 'PHONE' | 'EMAIL';
      value?: string;
      code: string;
      locale?: 'en' | 'hi';
      display_name?: string;
    },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifyOtp(body);
    res.cookie('kaamsetu_access', result.access_token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 2 * 60 * 60 * 1000,
    });
    res.cookie('kaamsetu_refresh', result.refresh_token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
    return result;
  }

  @Post('auth/refresh')
  async refresh(@Body() body: { refresh_token?: string }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = body.refresh_token || req.cookies?.kaamsetu_refresh;
    const result = await this.authService.refresh(token);
    res.cookie('kaamsetu_access', result.access_token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 2 * 60 * 60 * 1000,
    });
    res.cookie('kaamsetu_refresh', result.refresh_token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
    return result;
  }

  @Post('auth/logout')
  async logout(@Body() body: { refresh_token?: string }, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = body.refresh_token || req.cookies?.kaamsetu_refresh;
    res.clearCookie('kaamsetu_access');
    res.clearCookie('kaamsetu_refresh');
    return this.authService.logout(token);
  }

  @Post('auth/sso/demo-login')
  async demoSso(@Body() body: { email: string; org_slug: string }, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.demoSsoLogin(body);
    res.cookie('kaamsetu_access', result.access_token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 2 * 60 * 60 * 1000,
    });
    return result;
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('me')
  getMe(@CurrentUser() user: AuthUser) {
    return this.authService.getMe(user.id);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Patch('me')
  updateMe(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      locale?: 'en' | 'hi';
      display_name?: string;
      headline?: string;
      summary?: string;
      current_city_id?: string | null;
    },
  ) {
    return this.authService.updateMe(user.id, body);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('me/preferences')
  getPreferences(@CurrentUser() user: AuthUser) {
    return this.authService.getPreferences(user.id);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Patch('me/preferences')
  updatePreferences(@CurrentUser() user: AuthUser, @Body() body: any) {
    return this.authService.updatePreferences(user.id, body);
  }

  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('me/privacy-requests')
  createPrivacyRequest(@CurrentUser() user: AuthUser, @Body() body: { request_type: 'EXPORT' | 'DELETE' }) {
    return this.authService.createPrivacyRequest(user.id, body);
  }
}
