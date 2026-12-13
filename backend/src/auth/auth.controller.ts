import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { DevTokenDto } from './dto/dev-token.dto';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdatePasswordDto } from './dto/update-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { Public } from '../common/decorators/public.decorator';
import { AuthRateLimitGuard } from './auth-rate-limit.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';

@ApiTags('鉴权')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('register')
  @ApiOperation({ summary: '注册（注册即登录，直接返回令牌与用户信息）' })
  async register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('login')
  @ApiOperation({ summary: '登录，返回令牌与用户信息' })
  async login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Get('me')
  @ApiOperation({ summary: '获取当前登录用户（查库返回，含格式化注册时间）' })
  me(@CurrentUser() user: CurrentUserPayload) {
    return this.auth.me(user.userId);
  }

  @Put('profile')
  @ApiOperation({
    summary: '修改个人资料（昵称 / 邮箱，至少传一个，卡 A-补1）',
  })
  updateProfile(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.auth.updateProfile(user.userId, dto);
  }

  @Put('password')
  @ApiOperation({
    summary: '修改密码（旧密码验证，成功返回新令牌，卡 A-补2）',
  })
  updatePassword(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: UpdatePasswordDto,
  ) {
    return this.auth.updatePassword(user.userId, dto);
  }

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('forgot-password')
  @ApiOperation({ summary: '忘记密码：向已绑定邮箱发送 6 位验证码' })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.auth.forgotPassword(dto);
  }

  @Public()
  @UseGuards(AuthRateLimitGuard)
  @Post('reset-password')
  @ApiOperation({ summary: '重置密码：校验验证码后改密，并直接返回令牌' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }

  @Public()
  @Post('dev-token')
  @ApiOperation({
    summary: '【开发用】为指定用户签发令牌，便于联调自测；生产环境自动关闭',
  })
  async devToken(@Body() dto: DevTokenDto) {
    if (!this.isDevTokenEnabled()) {
      throw new NotFoundException();
    }
    const token = await this.auth.sign({
      userId: dto.userId,
      username: dto.username ?? `user-${dto.userId}`,
    });
    return {
      token,
      tokenType: 'Bearer',
      expiresIn: this.auth.expiresInSeconds,
    };
  }

  private isDevTokenEnabled(): boolean {
    return this.config.get<string>('APP_ENABLE_DEV_TOKEN', 'true') !== 'false';
  }
}
