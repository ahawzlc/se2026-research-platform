import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { RateLimitService } from './rate-limit.service';

/** 用真实 bcrypt 造哈希（降成本到 4 轮，只验证调用链，不测加密强度本身） */
const CORRECT_HASH = bcrypt.hashSync('Test1234', 4);
const OTHER_HASH = bcrypt.hashSync('Other123', 4);

/** user 表一行的最小快照 */
function buildUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 1n,
    username: 'zhangsan',
    passwordHash: CORRECT_HASH,
    nickname: '张三',
    avatar: '',
    email: 'zhangsan@example.com',
    publicUid: 'U0000000001',
    createdAt: new Date('2026-10-29T02:00:00Z'),
    updatedAt: new Date('2026-10-29T02:00:00Z'),
    deleted: 0,
    ...overrides,
  };
}

/** 构造 mock 依赖的 AuthService；返回 mock 便于逐用例覆写返回值 */
function createService() {
  const prisma = {
    user: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    teamMember: { findMany: jest.fn().mockResolvedValue([]) },
    passwordResetCode: {
      create: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
    },
  };
  const jwt = { signAsync: jest.fn().mockResolvedValue('token-abc') };
  const config = { get: jest.fn().mockReturnValue('604800') };
  // 注册时要分配对外 UID（线③ 卡 E-3）
  // ensurePublicUid：存量用户走 /auth/me、登录、注册时补分配 UID（评审意见 R1）
  const users = {
    allocatePublicUid: jest.fn().mockResolvedValue('U0000000001'),
    // ensurePublicUid 返回该用户当前的 UID（评审意见 R1）
    ensurePublicUid: jest.fn().mockResolvedValue('U0000000001'),
  };
  const rateLimit = { hit: jest.fn().mockReturnValue(true) };
  const mail = { sendCode: jest.fn().mockResolvedValue(undefined) };
  const service = new AuthService(
    jwt as unknown as JwtService,
    config as unknown as ConfigService,
    prisma as unknown as PrismaService,
    users as unknown as UsersService,
    rateLimit as unknown as RateLimitService,
    mail as unknown as MailService,
  );
  return { service, prisma, jwt, users, rateLimit, mail };
}

/** 与 AuthService 同口径的验证码哈希（config mock 的 JWT_SECRET 为 604800） */
function codeHashFor(userId: bigint, code: string): string {
  return crypto
    .createHmac('sha256', '604800')
    .update(`${userId}:${code}`)
    .digest('hex');
}

/** 断言抛出的 BizException 携带指定业务码与文案 */
async function expectBizError(
  promise: Promise<unknown>,
  code: number,
  message: string,
) {
  await expect(promise).rejects.toMatchObject({ code, message });
}

describe('AuthService.register', () => {
  it('用户名已存在时抛 409', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue({ id: 1n });
    await expectBizError(
      service.register({
        username: 'zhangsan',
        password: 'Test1234',
        nickname: '张三',
      }),
      409,
      '用户名已存在',
    );
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('并发下唯一索引冲突（P2002）同样收敛为 409', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.create.mockRejectedValue({ code: 'P2002' });
    await expectBizError(
      service.register({
        username: 'zhangsan',
        password: 'Test1234',
        nickname: '张三',
      }),
      409,
      '用户名已存在',
    );
  });

  it('注册成功返回令牌与安全用户信息，id 为字符串', async () => {
    const { service, prisma, jwt } = createService();
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue(buildUser());
    prisma.teamMember.findMany.mockResolvedValue([{ role: 'owner' }]);

    const result = await service.register({
      username: 'zhangsan',
      password: 'Test1234',
      nickname: '张三',
      email: 'zhangsan@example.com',
    });

    expect(result.token).toBe('token-abc');
    expect(result.tokenType).toBe('Bearer');
    expect(result.user).toEqual({
      id: '1',
      username: 'zhangsan',
      nickname: '张三',
      avatar: '',
      email: 'zhangsan@example.com',
      publicUid: 'U0000000001',
    });
    // 入库的是哈希而非明文；JwtService 收到的是最终载荷（sub 为字符串）
    const createCalls = prisma.user.create.mock.calls as Array<
      [{ data: { passwordHash: string; publicUid: string } }]
    >;
    expect(createCalls[0][0].data.passwordHash).not.toBe('Test1234');
    // 注册即分配对外 UID（线③ 卡 E-3）
    expect(createCalls[0][0].data.publicUid).toBe('U0000000001');
    expect(jwt.signAsync).toHaveBeenCalledWith({
      sub: '1',
      username: 'zhangsan',
      roles: ['owner'],
    });
  });
});

describe('AuthService.login', () => {
  it('用户不存在与密码错误统一报 401，不区分文案', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(null);
    await expectBizError(
      service.login({ username: 'nobody', password: 'Test1234' }),
      401,
      '用户名或密码错误',
    );

    prisma.user.findFirst.mockResolvedValue(
      buildUser({ passwordHash: OTHER_HASH }),
    );
    await expectBizError(
      service.login({ username: 'zhangsan', password: 'Test1234' }),
      401,
      '用户名或密码错误',
    );
  });

  it('登录成功签发令牌，角色快照按入组记录去重', async () => {
    const { service, prisma, jwt } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.teamMember.findMany.mockResolvedValue([
      { role: 'member' },
      { role: 'member' },
      { role: 'admin' },
    ]);

    const result = await service.login({
      username: 'zhangsan',
      password: 'Test1234',
    });

    expect(result.token).toBe('token-abc');
    expect(jwt.signAsync).toHaveBeenCalledWith({
      sub: '1',
      username: 'zhangsan',
      roles: ['member', 'admin'],
    });
  });
});

describe('AuthService.me', () => {
  it('载荷 id 非数字时按未授权处理', async () => {
    const { service } = createService();
    await expectBizError(service.me('abc'), 401, '未登录或登录已过期');
  });

  it('账号不存在或已删除时按未授权处理', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(null);
    await expectBizError(service.me('1'), 401, '账号不存在或已被删除');
  });

  it('返回字符串 id 与北京时间的注册时间', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());

    const profile = await service.me('1');

    expect(profile.id).toBe('1');
    expect(profile.createdAt).toBe('2026-10-29 10:00:00');
    expect(profile).not.toHaveProperty('passwordHash');
  });

  /**
   * 存量用户的 UID 在 /auth/me 补分配（评审意见 R1）。
   *
   * 早期实现只在 /users/me 分配，导致存量用户必须亲自点开「个人主页」
   * 才有 UID，在那之前别人加不了他、也发不了私信。
   * 启动路径走的是 /auth/me，所以这里必须调 ensurePublicUid。
   */
  it('调用 /auth/me 时会补分配 UID 并返回它', async () => {
    const { service, prisma, users } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    users.ensurePublicUid.mockResolvedValue('U0000000123');

    const profile = await service.me('1');

    expect(users.ensurePublicUid).toHaveBeenCalledWith(1n);
    expect(profile.publicUid).toBe('U0000000123');
  });
});

describe('AuthService.updateProfile（卡 A-补1）', () => {
  it('一个字段都不传 → 400', async () => {
    const { service } = createService();
    await expectBizError(
      service.updateProfile('1', {}),
      400,
      '请至少提供要修改的字段（nickname / email）',
    );
  });

  it('账号不存在 → 401，不触发更新', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(null);
    await expectBizError(
      service.updateProfile('1', { nickname: '新名' }),
      401,
      '账号不存在或已被删除',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('只改昵称：update 数据不含 email，返回结构与 me 一致', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.user.update.mockImplementation(
      (_args: { data: Record<string, string> }) =>
        Promise.resolve(buildUser({ ..._args.data })),
    );

    const profile = await service.updateProfile('1', { nickname: '张三丰' });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 1n },
        data: { nickname: '张三丰' },
      }),
    );
    expect(profile.nickname).toBe('张三丰');
    expect(profile.email).toBe('zhangsan@example.com');
    expect(profile.id).toBe('1');
    expect(profile.createdAt).toBe('2026-10-29 10:00:00');
    expect(profile).not.toHaveProperty('passwordHash');
  });

  it('同时改昵称与邮箱', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.user.update.mockImplementation(
      (_args: { data: Record<string, string> }) =>
        Promise.resolve(buildUser({ ..._args.data })),
    );

    await service.updateProfile('1', {
      nickname: '李四',
      email: 'lisi@example.com',
    });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { nickname: '李四', email: 'lisi@example.com' },
      }),
    );
  });
});

describe('AuthService.updatePassword（卡 A-补2）', () => {
  it('旧密码错误 → 401，不触发更新', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    await expectBizError(
      service.updatePassword('1', {
        oldPassword: 'Wrong123',
        newPassword: 'NewPass1234',
      }),
      401,
      '旧密码不正确',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('新密码与旧密码相同 → 400', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    await expectBizError(
      service.updatePassword('1', {
        oldPassword: 'Test1234',
        newPassword: 'Test1234',
      }),
      400,
      '新密码不能与旧密码相同',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('账号不存在 → 401', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(null);
    await expectBizError(
      service.updatePassword('1', {
        oldPassword: 'Test1234',
        newPassword: 'NewPass1234',
      }),
      401,
      '账号不存在或已被删除',
    );
  });

  it('成功：落新 hash 并返回令牌与用户信息', async () => {
    const { service, prisma, jwt } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.user.update.mockImplementation(
      (args: { data: { passwordHash: string } }) =>
        Promise.resolve(buildUser({ passwordHash: args.data.passwordHash })),
    );

    const result = await service.updatePassword('1', {
      oldPassword: 'Test1234',
      newPassword: 'NewPass1234',
    });

    const calls = prisma.user.update.mock.calls as unknown as Array<
      [{ data: { passwordHash: string } }]
    >;
    const savedHash = calls[0][0].data.passwordHash;
    expect(savedHash).not.toBe(CORRECT_HASH);
    expect(await bcrypt.compare('NewPass1234', savedHash)).toBe(true);
    expect(result.token).toBe('token-abc');
    expect(result.user.id).toBe('1');
    expect(result.user).not.toHaveProperty('passwordHash');
    expect(jwt.signAsync).toHaveBeenCalledTimes(1);
  });
});

describe('AuthService.forgotPassword（Issue #117）', () => {
  it('用户不存在 → 400 统一文案，不发旧码、不写码、不发信', async () => {
    const { service, prisma, mail } = createService();
    prisma.user.findFirst.mockResolvedValue(null);

    await expectBizError(
      service.forgotPassword({ username: 'nobody' }),
      400,
      '用户不存在或未绑定邮箱，无法自助找回',
    );
    expect(prisma.passwordResetCode.updateMany).not.toHaveBeenCalled();
    expect(prisma.passwordResetCode.create).not.toHaveBeenCalled();
    expect(mail.sendCode).not.toHaveBeenCalled();
  });

  it('邮箱为空串 → 400 同一文案', async () => {
    const { service, prisma, mail } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser({ email: '' }));

    await expectBizError(
      service.forgotPassword({ username: 'zhangsan' }),
      400,
      '用户不存在或未绑定邮箱，无法自助找回',
    );
    expect(prisma.passwordResetCode.create).not.toHaveBeenCalled();
    expect(mail.sendCode).not.toHaveBeenCalled();
  });

  it('成功：先作废旧码，再写 10 分钟有效的新码并发送 6 位数字', async () => {
    const { service, prisma, mail } = createService();
    const before = Date.now();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.passwordResetCode.updateMany.mockResolvedValue({ count: 1 });
    prisma.passwordResetCode.create.mockResolvedValue({ id: 1n });

    const result = await service.forgotPassword({ username: 'zhangsan' });

    expect(result.message).toBe('验证码已发送至绑定邮箱');
    expect(prisma.passwordResetCode.updateMany).toHaveBeenCalledWith({
      where: { userId: 1n, usedAt: null },
      data: { usedAt: expect.any(Date) as Date },
    });

    const createCalls = prisma.passwordResetCode.create.mock.calls as Array<
      [{ data: { userId: bigint; codeHash: string; expiresAt: Date } }]
    >;
    const created = createCalls[0][0].data;
    expect(created.userId).toBe(1n);
    // 10 分钟 TTL（允许测试执行的秒级抖动）
    expect(created.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 10 * 60 * 1000 - 2_000,
    );
    expect(created.expiresAt.getTime()).toBeLessThanOrEqual(
      Date.now() + 10 * 60 * 1000 + 2_000,
    );

    const sent = mail.sendCode.mock.calls[0] as [string, string];
    expect(sent[0]).toBe('zhangsan@example.com');
    expect(sent[1]).toMatch(/^\d{6}$/);
    // 落库的是 HMAC-SHA256 哈希，不是明文验证码
    expect(created.codeHash).not.toBe(sent[1]);
    expect(created.codeHash).toBe(codeHashFor(1n, sent[1]));
    expect(created.codeHash).toHaveLength(64);
  });

  it('同一用户名第 4 次请求触发限流 → 400', async () => {
    const { service, prisma, rateLimit } = createService();
    rateLimit.hit
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false);
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.passwordResetCode.updateMany.mockResolvedValue({ count: 0 });
    prisma.passwordResetCode.create.mockResolvedValue({ id: 1n });

    for (let i = 0; i < 3; i++) {
      await service.forgotPassword({ username: 'zhangsan' });
    }

    await expectBizError(
      service.forgotPassword({ username: 'zhangsan' }),
      400,
      '尝试过于频繁，请稍后再试',
    );
    expect(rateLimit.hit).toHaveBeenCalledTimes(4);
    // 第 4 次在限流处就被挡下，不再查库
    expect(prisma.user.findFirst).toHaveBeenCalledTimes(3);
  });
});

describe('AuthService.resetPassword（Issue #117）', () => {
  const future = () => new Date(Date.now() + 60_000);

  it('用户不存在 → 400「验证码错误或已过期」，不碰码表', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(null);

    await expectBizError(
      service.resetPassword({
        username: 'nobody',
        code: '123456',
        newPassword: 'NewPass1234',
      }),
      400,
      '验证码错误或已过期',
    );
    expect(prisma.passwordResetCode.findFirst).not.toHaveBeenCalled();
  });

  it('没有未使用的验证码 → 400', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.passwordResetCode.findFirst.mockResolvedValue(null);

    await expectBizError(
      service.resetPassword({
        username: 'zhangsan',
        code: '123456',
        newPassword: 'NewPass1234',
      }),
      400,
      '验证码错误或已过期',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('验证码已过期 → 400', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.passwordResetCode.findFirst.mockResolvedValue({
      id: 9n,
      userId: 1n,
      codeHash: codeHashFor(1n, '123456'),
      expiresAt: new Date(Date.now() - 1_000),
      usedAt: null,
      createdAt: new Date(),
    });

    await expectBizError(
      service.resetPassword({
        username: 'zhangsan',
        code: '123456',
        newPassword: 'NewPass1234',
      }),
      400,
      '验证码错误或已过期',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('验证码 hash 不匹配 → 400', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.passwordResetCode.findFirst.mockResolvedValue({
      id: 9n,
      userId: 1n,
      codeHash: codeHashFor(1n, '000000'),
      expiresAt: future(),
      usedAt: null,
      createdAt: new Date(),
    });

    await expectBizError(
      service.resetPassword({
        username: 'zhangsan',
        code: '123456',
        newPassword: 'NewPass1234',
      }),
      400,
      '验证码错误或已过期',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('抢占失败（并发下已被使用）→ 400，不改密码', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.passwordResetCode.findFirst.mockResolvedValue({
      id: 9n,
      userId: 1n,
      codeHash: codeHashFor(1n, '123456'),
      expiresAt: future(),
      usedAt: null,
      createdAt: new Date(),
    });
    prisma.passwordResetCode.updateMany.mockResolvedValue({ count: 0 });

    await expectBizError(
      service.resetPassword({
        username: 'zhangsan',
        code: '123456',
        newPassword: 'NewPass1234',
      }),
      400,
      '验证码错误或已过期',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('成功：条件占用验证码、落新密码 hash，并返回 token + user', async () => {
    const { service, prisma, jwt } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.passwordResetCode.findFirst.mockResolvedValue({
      id: 9n,
      userId: 1n,
      codeHash: codeHashFor(1n, '123456'),
      expiresAt: future(),
      usedAt: null,
      createdAt: new Date(),
    });
    prisma.passwordResetCode.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.update.mockImplementation(
      (args: { data: { passwordHash: string } }) =>
        Promise.resolve(buildUser({ passwordHash: args.data.passwordHash })),
    );

    const result = await service.resetPassword({
      username: 'zhangsan',
      code: '123456',
      newPassword: 'NewPass1234',
    });

    // 条件更新抢占：只有仍未被使用的记录才会被占用
    expect(prisma.passwordResetCode.updateMany).toHaveBeenCalledWith({
      where: { id: 9n, usedAt: null },
      data: { usedAt: expect.any(Date) as Date },
    });

    const updateCalls = prisma.user.update.mock.calls as unknown as Array<
      [{ data: { passwordHash: string } }]
    >;
    const savedHash = updateCalls[0][0].data.passwordHash;
    expect(savedHash).not.toBe(CORRECT_HASH);
    expect(await bcrypt.compare('NewPass1234', savedHash)).toBe(true);

    expect(result.token).toBe('token-abc');
    expect(result.tokenType).toBe('Bearer');
    expect(result.user.id).toBe('1');
    expect(result.user).not.toHaveProperty('passwordHash');
    // 返回体与登录/改密同款：持有令牌即可自动登录
    expect(jwt.signAsync).toHaveBeenCalledWith({
      sub: '1',
      username: 'zhangsan',
      roles: [],
    });
  });
});
