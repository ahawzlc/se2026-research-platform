import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import type { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BizException } from '../common/result';
import { formatDateTime, toIdString } from '../common/datetime';
import { isUniqueViolation } from '../common/prisma-errors';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { RateLimitService } from './rate-limit.service';
import type { RegisterDto } from './dto/register.dto';
import type { LoginDto } from './dto/login.dto';
import type { UpdateProfileDto } from './dto/update-profile.dto';
import type { UpdatePasswordDto } from './dto/update-password.dto';
import type { ForgotPasswordDto } from './dto/forgot-password.dto';
import type { ResetPasswordDto } from './dto/reset-password.dto';

/** JWT 载荷：sub 为用户主键（字符串形式，避免超出 Number 精度） */
export interface JwtPayload {
  sub: string;
  username: string;
  /** 课题组角色快照，仅用于粗粒度校验，最终权限以 team_member 表为准 */
  roles?: string[];
}

export interface SignTokenInput {
  userId: bigint | number | string;
  username: string;
  roles?: string[];
}

/** 对外暴露的用户信息（绝不含 passwordHash） */
export interface SafeUser {
  id: string;
  username: string;
  nickname: string;
  avatar: string;
  email: string;
  /** 对外展示的 UID（线③ 卡 E-3：注册时分配，创建后不可变） */
  publicUid: string;
}

/** 注册 / 登录的成功返回：注册即登录态，前端 LoginResult 按此形状消费 */
export interface AuthResult {
  token: string;
  tokenType: 'Bearer';
  /** 有效期（秒），供前端提示 */
  expiresIn: number;
  user: SafeUser;
}

/** GET /auth/me 的返回：在 SafeUser 基础上附格式化后的注册时间 */
export interface UserProfile extends SafeUser {
  createdAt: string;
}

/** bcrypt 计算成本；课程项目取 10（约 100ms/次），兼顾安全与本地联调速度 */
const BCRYPT_SALT_ROUNDS = 10;

/** 忘记密码限流：同一用户名 3 次/分钟（防定向刷验证码） */
const FORGOT_PER_USER_PER_MINUTE = 3;

/** 重置密码限流：同一用户名 10 次/分钟（给输错留余量，仍能挡暴力枚举） */
const RESET_PER_USER_PER_MINUTE = 10;

const RATE_LIMIT_WINDOW_MS = 60_000;

/** 验证码有效期 10 分钟（与邮件正文文案一致） */
const RESET_CODE_TTL_MS = 10 * 60 * 1000;

/** 验证码校验失败统一文案：不区分「无记录 / 过期 / 不匹配」，防枚举 */
const INVALID_RESET_CODE = '验证码错误或已过期';

/** 限流触发文案（与 AuthRateLimitGuard 的 400 风格一致：错误码集合无 429） */
const RATE_LIMITED = '尝试过于频繁，请稍后再试';

/**
 * 鉴权服务：令牌签发校验 + 注册 / 登录 / 当前用户（任务卡 A-1）。
 *
 * 按红线约定：注册与登录不产生任何埋点（ActivityType 固定 9 类，无对应类型）。
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly rateLimit: RateLimitService,
    private readonly mail: MailService,
  ) {}

  // ---------------------------------------------------------------- 令牌

  /** 签发访问令牌 */
  async sign(input: SignTokenInput): Promise<string> {
    const payload: JwtPayload = {
      sub: String(input.userId),
      username: input.username,
      roles: input.roles ?? [],
    };
    return this.jwt.signAsync(payload);
  }

  /** 校验令牌并返回载荷；失败会抛异常 */
  async verify(token: string): Promise<JwtPayload> {
    return this.jwt.verifyAsync<JwtPayload>(token);
  }

  /** 令牌有效期（秒），用于前端提示 */
  get expiresInSeconds(): number {
    return Number(this.config.get<string>('JWT_EXPIRES_IN_SECONDS', '604800'));
  }

  // ---------------------------------------------------------------- 业务

  /** 注册：用户名唯一（预查 + 唯一索引双保险），密码只存 bcrypt 哈希 */
  async register(dto: RegisterDto): Promise<AuthResult> {
    const existing = await this.prisma.user.findFirst({
      where: { username: dto.username, deleted: 0 },
      select: { id: true },
    });
    if (existing) {
      throw BizException.conflict('用户名已存在');
    }

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_SALT_ROUNDS);
    let user: User;
    try {
      user = await this.prisma.user.create({
        data: {
          username: dto.username,
          passwordHash,
          nickname: dto.nickname,
          email: dto.email ?? '',
          // 对外 UID（线③ 卡 E-3）：注册即分配，唯一且创建后不可变
          publicUid: await this.users.allocatePublicUid(),
        },
      });
    } catch (error) {
      // 并发注册同一用户名时由唯一索引兜底，仍按 409 返回
      if (isUniqueViolation(error)) {
        throw BizException.conflict('用户名已存在');
      }
      throw error;
    }
    return this.issueAuthResult(user);
  }

  /** 登录：用户不存在 / 密码错误 / 账号已删统一报错，不泄露可探测信息 */
  async login(dto: LoginDto): Promise<AuthResult> {
    const user = await this.prisma.user.findFirst({
      where: { username: dto.username, deleted: 0 },
    });
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      throw BizException.unauthorized('用户名或密码错误');
    }
    return this.issueAuthResult(user);
  }

  /** 当前用户：按令牌载荷查库，账号已删除则视为登录态失效 */
  async me(userId: string): Promise<UserProfile> {
    const user = await this.findActiveUser(userId);
    // 存量用户的 UID 在这里补分配（评审意见 R1）：
    // 启动路径走的是 /auth/me 而不是 /users/me，
    // 若不分配，存量用户必须亲自点开「个人主页」才有 UID，
    // 在那之前别人加不了他、也发不了私信。
    const publicUid = await this.users.ensurePublicUid(user.id);
    return {
      ...this.toSafeUser({ ...user, publicUid }),
      createdAt: formatDateTime(user.createdAt),
    };
  }

  /** 修改个人资料（卡 A-补1）：只能改本人，成功返回结构与 /auth/me 一致 */
  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<UserProfile> {
    if (dto.nickname === undefined && dto.email === undefined) {
      throw BizException.param('请至少提供要修改的字段（nickname / email）');
    }
    const user = await this.findActiveUser(userId);
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        ...(dto.nickname !== undefined ? { nickname: dto.nickname } : {}),
        ...(dto.email !== undefined ? { email: dto.email } : {}),
      },
    });
    // 同样补分配 UID（与 /auth/me、登录注册口径一致，见评审意见 R1）
    const publicUid = await this.users.ensurePublicUid(updated.id);
    return {
      ...this.toSafeUser({ ...updated, publicUid }),
      createdAt: formatDateTime(updated.createdAt),
    };
  }

  /**
   * 修改密码（卡 A-补2）：旧密码验证通过后落新 hash，并签发新令牌返回。
   * 已知取舍（见任务卡）：无状态 JWT 无黑名单，旧令牌接受 7 天自然过期。
   */
  async updatePassword(
    userId: string,
    dto: UpdatePasswordDto,
  ): Promise<AuthResult> {
    const user = await this.findActiveUser(userId);
    if (!(await bcrypt.compare(dto.oldPassword, user.passwordHash))) {
      throw BizException.unauthorized('旧密码不正确');
    }
    if (dto.oldPassword === dto.newPassword) {
      throw BizException.param('新密码不能与旧密码相同');
    }
    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_SALT_ROUNDS);
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });
    return this.issueAuthResult(updated);
  }

  /**
   * 忘记密码（Issue #117）：按用户名查绑定邮箱，作废旧码后发新验证码。
   *
   * 用户不存在与未绑定邮箱走同一文案，避免用用户名探测账号是否存在。
   * 发信失败向上抛：此时码已落库但用户没收到，前端可再次请求（会先作废旧码）。
   */
  async forgotPassword(dto: ForgotPasswordDto): Promise<{ message: string }> {
    if (
      !this.rateLimit.hit(
        `forgot:${dto.username.toLowerCase()}`,
        FORGOT_PER_USER_PER_MINUTE,
        RATE_LIMIT_WINDOW_MS,
      )
    ) {
      throw BizException.param(RATE_LIMITED);
    }

    const user = await this.prisma.user.findFirst({
      where: { username: dto.username, deleted: 0 },
    });
    if (!user || !user.email) {
      throw BizException.param('用户不存在或未绑定邮箱，无法自助找回');
    }

    const now = new Date();
    // 旧码全部作废：同一时间只允许最新一封邮件里的码可用
    await this.prisma.passwordResetCode.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: now },
    });

    const code = crypto.randomInt(100000, 1000000).toString();
    await this.prisma.passwordResetCode.create({
      data: {
        userId: user.id,
        codeHash: this.hashResetCode(user.id, code),
        expiresAt: new Date(now.getTime() + RESET_CODE_TTL_MS),
      },
    });

    await this.mail.sendCode(user.email, code);
    return { message: '验证码已发送至绑定邮箱' };
  }

  /**
   * 重置密码（Issue #117）：验证码校验通过后改密，并直接返回登录态令牌。
   *
   * 所有校验失败（用户不存在 / 无未用码 / 过期 / hash 不匹配 / 并发抢占失败）
   * 统一 400「验证码错误或已过期」，不泄露具体原因。
   */
  async resetPassword(dto: ResetPasswordDto): Promise<AuthResult> {
    if (
      !this.rateLimit.hit(
        `reset:${dto.username.toLowerCase()}`,
        RESET_PER_USER_PER_MINUTE,
        RATE_LIMIT_WINDOW_MS,
      )
    ) {
      throw BizException.param(RATE_LIMITED);
    }

    const user = await this.prisma.user.findFirst({
      where: { username: dto.username, deleted: 0 },
    });
    if (!user) {
      throw BizException.param(INVALID_RESET_CODE);
    }

    // 只认最新一条未使用的码（旧码在 forgot 时已作废，这里取 id 最大兜底）
    const record = await this.prisma.passwordResetCode.findFirst({
      where: { userId: user.id, usedAt: null },
      orderBy: { id: 'desc' },
    });
    const now = new Date();
    if (
      !record ||
      record.expiresAt.getTime() <= now.getTime() ||
      record.codeHash !== this.hashResetCode(user.id, dto.code)
    ) {
      throw BizException.param(INVALID_RESET_CODE);
    }

    // 条件更新抢占：并发下两个请求只有一个能把 usedAt 从 NULL 改掉
    const claimed = await this.prisma.passwordResetCode.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: now },
    });
    if (claimed.count === 0) {
      throw BizException.param(INVALID_RESET_CODE);
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_SALT_ROUNDS);
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });
    return this.issueAuthResult(updated);
  }

  // ---------------------------------------------------------------- 内部

  /** 验证码哈希：HMAC-SHA256(JWT_SECRET, `${userId}:${code}`) 的 hex */
  private hashResetCode(userId: bigint, code: string): string {
    const secret =
      this.config.get<string>('JWT_SECRET') ?? 'dev-only-insecure-secret';
    return crypto
      .createHmac('sha256', secret)
      .update(`${userId}:${code}`)
      .digest('hex');
  }

  /** 校验 id 形态并查找未删除用户 */
  private async findActiveUser(userId: string): Promise<User> {
    if (!/^\d+$/.test(userId)) {
      throw BizException.unauthorized();
    }
    const user = await this.prisma.user.findFirst({
      where: { id: BigInt(userId), deleted: 0 },
    });
    if (!user) {
      throw BizException.unauthorized('账号不存在或已被删除');
    }
    return user;
  }

  private async issueAuthResult(user: User): Promise<AuthResult> {
    // 存量用户登录时补分配 UID（评审意见 R1）：
    // 登录/注册/改密都经由这里返回本人信息，与 /auth/me 口径一致。
    const publicUid = await this.users.ensurePublicUid(user.id);
    const roles = await this.loadRoleSnapshot(user.id);
    const token = await this.sign({
      userId: user.id,
      username: user.username,
      roles,
    });
    return {
      token,
      tokenType: 'Bearer',
      expiresIn: this.expiresInSeconds,
      user: this.toSafeUser({ ...user, publicUid }),
    };
  }

  /** 令牌 roles 只是入组角色快照（去重），细粒度权限校验一律查 team_member */
  private async loadRoleSnapshot(userId: bigint): Promise<string[]> {
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId, deleted: 0 },
      select: { role: true },
    });
    return [...new Set(memberships.map((item) => item.role))];
  }

  private toSafeUser(user: User): SafeUser {
    return {
      id: toIdString(user.id),
      username: user.username,
      nickname: user.nickname,
      avatar: user.avatar,
      email: user.email,
      publicUid: user.publicUid ?? '',
    };
  }
}
