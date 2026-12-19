import type { Prisma } from '@prisma/client';
import { TeamsService } from './teams.service';
import { PrismaService } from '../prisma/prisma.service';
import { INVITE_CODE_PATTERN } from './dto/join-team.dto';

/** 单测里的 tx 只是涉及的那几张表的替身，传给 service 时按 Prisma 事务客户端看待 */
const asTx = (tx: unknown): Prisma.TransactionClient =>
  tx as Prisma.TransactionClient;

/** team 表一行快照 */
function buildTeam(overrides: Record<string, unknown> = {}) {
  return {
    id: 7n,
    name: '智能感知课题组',
    description: '',
    inviteCode: 'A3BK7QXR',
    ownerId: 1n,
    createdAt: new Date('2026-10-29T02:00:00Z'),
    updatedAt: new Date('2026-10-29T02:00:00Z'),
    deleted: 0,
    ...overrides,
  };
}

/** team_member 表一行快照（user 关联按需附加） */
function buildMember(overrides: Record<string, unknown> = {}) {
  return {
    id: 100n,
    teamId: 7n,
    userId: 1n,
    role: 'owner',
    createdAt: new Date('2026-10-29T02:00:00Z'),
    updatedAt: new Date('2026-10-29T02:00:00Z'),
    deleted: 0,
    ...overrides,
  };
}

const userBrief = {
  username: 'zhangsan',
  nickname: '张三',
  avatar: '',
  email: 'z@example.com',
  passwordHash: 'SECRET-HASH',
};

function createService() {
  const tx = {
    team: { create: jest.fn(), update: jest.fn() },
    teamMember: {
      create: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    $queryRaw: jest.fn(),
  };
  const prisma = {
    team: { findFirst: jest.fn() },
    teamMember: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
    },
    // 交互式事务：直接把 tx 交给回调执行
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const service = new TeamsService(prisma as unknown as PrismaService);
  return { service, prisma, tx };
}

async function expectBizError(
  promise: Promise<unknown>,
  code: number,
  message: string,
) {
  await expect(promise).rejects.toMatchObject({ code, message });
}

describe('TeamsService.createTeam', () => {
  it('同一事务写入 team 与组长记录，返回符合模式的邀请码', async () => {
    const { service, prisma, tx } = createService();
    tx.team.create.mockResolvedValue(buildTeam());

    const result = await service.createTeam('1', {
      name: '智能感知课题组',
      description: '',
    });

    expect(result.id).toBe('7');
    expect(result.inviteCode).toMatch(INVITE_CODE_PATTERN);
    expect(result.ownerId).toBe('1');
    // 组长记录与 team 同事务写入
    expect(tx.teamMember.create).toHaveBeenCalledWith({
      data: { teamId: 7n, userId: 1n, role: 'owner' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('邀请码撞唯一索引时换码重试，仍失败则报 500', async () => {
    const { service, tx } = createService();
    tx.team.create
      .mockRejectedValueOnce({ code: 'P2002' })
      .mockRejectedValueOnce({ code: 'P2002' })
      .mockResolvedValueOnce(buildTeam());

    const recovered = await service.createTeam('1', { name: 'A组' });
    expect(recovered.id).toBe('7');

    tx.team.create.mockReset();
    tx.team.create
      .mockRejectedValueOnce({ code: 'P2002' })
      .mockRejectedValueOnce({ code: 'P2002' })
      .mockRejectedValueOnce({ code: 'P2002' });
    await expectBizError(
      service.createTeam('1', { name: 'A组' }),
      500,
      '邀请码生成失败，请重试',
    );
  });
});

describe('TeamsService.createTeamInTransaction（卡 E-2 接缝）', () => {
  it('在调用方事务内写入 team 与组长记录，返回带邀请码的 team 行', async () => {
    const { service, prisma, tx } = createService();
    // 替身把收到的邀请码原样回显，这样才能断言「传给建组的码 = 返回的码」
    tx.team.create.mockImplementation(
      ({ data }: { data: { inviteCode: string } }) =>
        buildTeam({ inviteCode: data.inviteCode }),
    );

    const team = await service.createTeamInTransaction(asTx(tx), 1n, {
      name: '互联网+项目',
      description: '自动创建',
    });

    expect(team.id).toBe(7n);
    expect(team.inviteCode).toMatch(INVITE_CODE_PATTERN);
    expect(tx.team.create).toHaveBeenCalledWith({
      data: {
        name: '互联网+项目',
        description: '自动创建',
        ownerId: 1n,
        inviteCode: team.inviteCode,
      },
    });
    expect(tx.teamMember.create).toHaveBeenCalledWith({
      data: { teamId: 7n, userId: 1n, role: 'owner' },
    });
    // 事务由调用方开启：方法自身不再包一层 $transaction
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('邀请码碰撞时换码重试，三次仍失败报 500', async () => {
    const { service, tx } = createService();
    tx.team.create
      .mockRejectedValueOnce({ code: 'P2002' })
      .mockResolvedValueOnce(buildTeam());

    const team = await service.createTeamInTransaction(asTx(tx), 1n, {
      name: 'A组',
    });
    expect(team.id).toBe(7n);

    tx.team.create.mockReset();
    tx.team.create.mockRejectedValue({ code: 'P2002' });
    await expectBizError(
      service.createTeamInTransaction(asTx(tx), 1n, { name: 'A组' }),
      500,
      '邀请码生成失败，请重试',
    );
    // 建组失败时不留下组长记录
    expect(tx.teamMember.create).toHaveBeenCalledTimes(1);
  });

  it('其他数据库错误原样抛出，不重试', async () => {
    const { service, tx } = createService();
    tx.team.create.mockRejectedValue(new Error('connection lost'));

    await expect(
      service.createTeamInTransaction(asTx(tx), 1n, { name: 'A组' }),
    ).rejects.toThrow('connection lost');
    expect(tx.team.create).toHaveBeenCalledTimes(1);
  });
});

describe('TeamsService.ensureMemberInTransaction（卡 E-2 接缝）', () => {
  it('非成员 → 新增 member 行，返回 true（本次新增了成员）', async () => {
    const { service, tx } = createService();
    tx.teamMember.findFirst.mockResolvedValue(null);

    await expect(
      service.ensureMemberInTransaction(asTx(tx), 7n, 9n),
    ).resolves.toBe(true);

    expect(tx.teamMember.create).toHaveBeenCalledWith({
      data: { teamId: 7n, userId: 9n, role: 'member' },
    });
  });

  it('查询之后被并发入组（撞唯一键）→ 不重复写入，返回 false', async () => {
    const { service, tx } = createService();
    tx.teamMember.findFirst.mockResolvedValue(null);
    tx.teamMember.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.ensureMemberInTransaction(asTx(tx), 7n, 9n),
    ).resolves.toBe(false);
  });

  it('写入时的其他数据库错误原样抛出', async () => {
    const { service, tx } = createService();
    tx.teamMember.findFirst.mockResolvedValue(null);
    tx.teamMember.create.mockRejectedValue(new Error('connection lost'));

    await expect(
      service.ensureMemberInTransaction(asTx(tx), 7n, 9n),
    ).rejects.toThrow('connection lost');
  });

  it('曾退出（软删）的成员 → 恢复原行而不是新增，返回 true', async () => {
    const { service, tx } = createService();
    tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ id: 101n, userId: 9n, deleted: 1 }),
    );
    tx.teamMember.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.ensureMemberInTransaction(asTx(tx), 7n, 9n),
    ).resolves.toBe(true);

    // 带 deleted: 1 条件：被并发恢复时不会重复写
    expect(tx.teamMember.updateMany).toHaveBeenCalledWith({
      where: { id: 101n, deleted: 1 },
      data: { deleted: 0, role: 'member' },
    });
    expect(tx.teamMember.create).not.toHaveBeenCalled();
  });

  it('恢复时发现已被并发恢复 → 返回 false（不是本次新增）', async () => {
    const { service, tx } = createService();
    tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ id: 101n, userId: 9n, deleted: 1 }),
    );
    tx.teamMember.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.ensureMemberInTransaction(asTx(tx), 7n, 9n),
    ).resolves.toBe(false);
  });

  it('已是有效成员 → 不写入、返回 false（申请人可能已凭邀请码先入组）', async () => {
    const { service, tx } = createService();
    tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ id: 101n, userId: 9n, role: 'member' }),
    );

    await expect(
      service.ensureMemberInTransaction(asTx(tx), 7n, 9n),
    ).resolves.toBe(false);

    expect(tx.teamMember.create).not.toHaveBeenCalled();
    expect(tx.teamMember.updateMany).not.toHaveBeenCalled();
  });
});

describe('TeamsService.join', () => {
  it('邀请码无效抛 404', async () => {
    const { service, prisma } = createService();
    prisma.team.findFirst.mockResolvedValue(null);
    await expectBizError(
      service.join('2', { inviteCode: 'ZZZZ9999' }),
      404,
      '邀请码无效',
    );
  });

  it('已是成员抛 409', async () => {
    const { service, prisma } = createService();
    prisma.team.findFirst.mockResolvedValue(buildTeam());
    prisma.teamMember.findFirst.mockResolvedValue(buildMember({ userId: 2n }));
    await expectBizError(
      service.join('2', { inviteCode: 'A3BK7QXR' }),
      409,
      '已在课题组中',
    );
  });

  it('曾退出（软删）的成员复用原行恢复，而不是新增', async () => {
    const { service, prisma } = createService();
    prisma.team.findFirst.mockResolvedValue(buildTeam());
    prisma.teamMember.findFirst.mockResolvedValue(
      buildMember({ userId: 2n, deleted: 1 }),
    );
    prisma.teamMember.count.mockResolvedValue(4);

    const result = await service.join('2', { inviteCode: 'A3BK7QXR' });

    expect(prisma.teamMember.update).toHaveBeenCalledWith({
      where: { id: 100n },
      data: { deleted: 0, role: 'member' },
    });
    expect(prisma.teamMember.create).not.toHaveBeenCalled();
    expect(result.role).toBe('member');
    expect(result.id).toBe('7');
    // memberCount 只统计未删成员且用户未注销的行
    expect(prisma.teamMember.count).toHaveBeenCalledWith({
      where: { teamId: 7n, deleted: 0, user: { deleted: 0 } },
    });
    expect(result.memberCount).toBe(4);
  });

  it('新成员正常插入 member 记录', async () => {
    const { service, prisma } = createService();
    prisma.team.findFirst.mockResolvedValue(buildTeam());
    prisma.teamMember.findFirst.mockResolvedValue(null);
    prisma.teamMember.count.mockResolvedValue(1);

    const result = await service.join('2', { inviteCode: 'A3BK7QXR' });

    expect(prisma.teamMember.create).toHaveBeenCalledWith({
      data: { teamId: 7n, userId: 2n, role: 'member' },
    });
    expect(result.memberCount).toBe(1);
  });
});

describe('TeamsService.myTeams', () => {
  it('过滤已删除的组，返回角色、有效成员数与入组时间', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { ...buildMember({ role: 'owner' }), team: buildTeam() },
      {
        ...buildMember({ id: 101n, userId: 1n, teamId: 8n, role: 'member' }),
        team: buildTeam({ id: 8n, deleted: 1 }),
      },
    ]);
    // 一次 groupBy 拿齐各组成员数，不逐组 count（N+1）
    prisma.teamMember.groupBy.mockResolvedValue([
      { teamId: 7n, _count: { _all: 3 } },
    ]);

    const teams = await service.myTeams('1');

    expect(teams).toHaveLength(1);
    expect(teams[0]).toMatchObject({
      id: '7',
      role: 'owner',
      memberCount: 3,
      joinedAt: '2026-10-29 10:00:00',
    });
    expect(prisma.teamMember.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.teamMember.groupBy).toHaveBeenCalledWith({
      by: ['teamId'],
      where: { teamId: { in: [7n] }, deleted: 0, user: { deleted: 0 } },
      _count: { _all: true },
    });
  });

  it('分组结果缺失的组按 0 个成员返回', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { ...buildMember({ role: 'owner' }), team: buildTeam() },
    ]);
    prisma.teamMember.groupBy.mockResolvedValue([]);

    const teams = await service.myTeams('1');

    expect(teams[0].memberCount).toBe(0);
  });
});

describe('TeamsService.listMembers', () => {
  it('组不存在抛 404，路径 id 非数字同样 404', async () => {
    const { service } = createService();
    await expectBizError(
      service.listMembers('abc', '1', {}),
      404,
      '课题组不存在',
    );
    await expectBizError(
      service.listMembers('999', '1', {}),
      404,
      '课题组不存在',
    );
  });

  it('非本组成员抛 403', async () => {
    const { service, prisma } = createService();
    prisma.team.findFirst.mockResolvedValue(buildTeam());
    prisma.teamMember.findFirst.mockResolvedValue(null);
    await expectBizError(
      service.listMembers('7', '2', {}),
      403,
      '不是该课题组的成员，无权访问',
    );
  });

  it('返回分页结构，成员条目不含 passwordHash', async () => {
    const { service, prisma } = createService();
    prisma.team.findFirst.mockResolvedValue(buildTeam());
    prisma.teamMember.findFirst.mockResolvedValue(buildMember());
    prisma.teamMember.count.mockResolvedValue(2);
    prisma.teamMember.findMany.mockResolvedValue([
      { ...buildMember(), user: userBrief },
      {
        ...buildMember({ id: 101n, userId: 2n, role: 'member' }),
        user: userBrief,
      },
    ]);

    const result = await service.listMembers('7', '1', { page: 1, size: 10 });

    expect(result.total).toBe(2);
    expect(result.page).toBe(1);
    expect(result.list[0]).toEqual({
      userId: '1',
      username: 'zhangsan',
      nickname: '张三',
      avatar: '',
      email: 'z@example.com',
      role: 'owner',
      joinedAt: '2026-10-29 10:00:00',
    });
    expect(JSON.stringify(result)).not.toContain('SECRET-HASH');
  });
});

describe('TeamsService.getInviteCode（Issue #92）', () => {
  function setup(role: string | null) {
    const ctx = createService();
    ctx.prisma.team.findFirst.mockResolvedValue(buildTeam());
    ctx.prisma.teamMember.findFirst.mockResolvedValue(
      role ? buildMember({ role }) : null,
    );
    return ctx;
  }

  it('组长可取回邀请码', async () => {
    const { service } = setup('owner');

    await expect(service.getInviteCode('7', '1')).resolves.toEqual({
      inviteCode: 'A3BK7QXR',
    });
  });

  it('管理员/普通成员抛 403', async () => {
    for (const role of ['admin', 'member']) {
      const { service } = setup(role);
      await expectBizError(
        service.getInviteCode('7', '2'),
        403,
        '仅组长可查看邀请码',
      );
    }
  });

  it('组不存在或路径 id 非数字抛 404', async () => {
    const { service } = setup('owner');
    await expectBizError(
      service.getInviteCode('abc', '1'),
      404,
      '课题组不存在',
    );

    const ctx = createService();
    ctx.prisma.team.findFirst.mockResolvedValue(null);
    await expectBizError(
      ctx.service.getInviteCode('999', '1'),
      404,
      '课题组不存在',
    );
  });

  it('非本组成员抛 403', async () => {
    const { service } = setup(null);
    await expectBizError(
      service.getInviteCode('7', '2'),
      403,
      '不是该课题组的成员，无权访问',
    );
  });
});

describe('TeamsService.updateMemberRole', () => {
  function setupOperator(role: string) {
    const ctx = createService();
    ctx.prisma.team.findFirst.mockResolvedValue(buildTeam());
    ctx.prisma.teamMember.findFirst.mockResolvedValue(buildMember({ role }));
    return ctx;
  }

  it('非组长操作抛 403', async () => {
    const { service, prisma } = setupOperator('member');
    prisma.teamMember.findFirst
      .mockResolvedValueOnce(buildMember({ role: 'member' })) // 操作者
      .mockResolvedValueOnce(buildMember({ id: 101n, userId: 2n })); // 目标
    await expectBizError(
      service.updateMemberRole('7', '2', '3', { role: 'admin' }),
      403,
      '仅组长可修改成员角色',
    );
  });

  it('目标不是成员抛 404，目标是组长抛 400', async () => {
    const { service, prisma } = setupOperator('owner');
    prisma.teamMember.findFirst
      .mockResolvedValueOnce(buildMember({ role: 'owner' })) // 操作者
      .mockResolvedValueOnce(null); // 目标不存在
    await expectBizError(
      service.updateMemberRole('7', '1', '99', { role: 'admin' }),
      404,
      '该用户不是课题组成员',
    );

    const { service: s2, prisma: p2 } = setupOperator('owner');
    p2.teamMember.findFirst
      .mockResolvedValueOnce(buildMember({ role: 'owner' })) // 操作者
      .mockResolvedValueOnce(
        buildMember({ id: 100n, userId: 1n, role: 'owner' }),
      ); // 目标=组长本人
    await expectBizError(
      s2.updateMemberRole('7', '1', '1', { role: 'admin' }),
      400,
      '不能修改组长的角色',
    );
  });

  it('组长改成员角色成功，返回更新后的成员条目', async () => {
    const { service, prisma } = setupOperator('owner');
    prisma.teamMember.findFirst
      .mockResolvedValueOnce(buildMember({ role: 'owner' })) // 操作者
      .mockResolvedValueOnce(
        buildMember({ id: 101n, userId: 2n, role: 'member' }),
      ) // 目标
      .mockResolvedValueOnce({
        ...buildMember({ id: 101n, userId: 2n, role: 'admin' }),
        user: userBrief,
      }); // 更新后回读
    prisma.teamMember.update.mockResolvedValue({});

    const result = await service.updateMemberRole('7', '1', '2', {
      role: 'admin',
    });

    expect(prisma.teamMember.update).toHaveBeenCalledWith({
      where: { id: 101n },
      data: { role: 'admin' },
    });
    expect(result.role).toBe('admin');
    expect(result.userId).toBe('2');
  });
});

/** 退出/转让/移除共用：让 lockTeam 返回有效行（FOR UPDATE 原生 SQL） */
function lockTeamOk(ctx: ReturnType<typeof createService>) {
  ctx.tx.$queryRaw.mockResolvedValue([{ id: 7n, ownerId: 1n }]);
}

describe('TeamsService.leaveTeam（Issue #77）', () => {
  it('路径 id 非数字或组不存在抛 404（锁行返回空）', async () => {
    const ctx = createService();
    await expectBizError(
      ctx.service.leaveTeam('abc', '1'),
      404,
      '课题组不存在',
    );
    ctx.tx.$queryRaw.mockResolvedValue([]);
    await expectBizError(
      ctx.service.leaveTeam('999', '1'),
      404,
      '课题组不存在',
    );
  });

  it('非本组成员抛 403', async () => {
    const ctx = createService();
    lockTeamOk(ctx);
    ctx.tx.teamMember.findFirst.mockResolvedValue(null);
    await expectBizError(
      ctx.service.leaveTeam('7', '2'),
      403,
      '不是该课题组的成员，无权访问',
    );
  });

  it('组长且组内还有其他成员：抛 409 提示先转让', async () => {
    const ctx = createService();
    lockTeamOk(ctx);
    ctx.tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ role: 'owner' }),
    );
    ctx.tx.teamMember.count.mockResolvedValue(2);
    await expectBizError(
      ctx.service.leaveTeam('7', '1'),
      409,
      '组长退出前请先将组长转让给其他成员',
    );
    expect(ctx.tx.teamMember.update).not.toHaveBeenCalled();
    expect(ctx.tx.team.update).not.toHaveBeenCalled();
  });

  it('组长且仅剩自己一人：同事务软删成员行与课题组（退出并解散）', async () => {
    const ctx = createService();
    lockTeamOk(ctx);
    ctx.tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ role: 'owner' }),
    );
    ctx.tx.teamMember.count.mockResolvedValue(0);

    const result = await ctx.service.leaveTeam('7', '1');

    expect(result).toEqual({ left: true, dissolved: true });
    expect(ctx.tx.teamMember.update).toHaveBeenCalledWith({
      where: { id: 100n },
      data: { deleted: 1 },
    });
    expect(ctx.tx.team.update).toHaveBeenCalledWith({
      where: { id: 7n },
      data: { deleted: 1 },
    });
    // 事务内先锁 team 行再读成员，防止并发转让/解散
    const [sql] = ctx.tx.$queryRaw.mock.calls[0] as [unknown];
    expect(String(sql)).toContain('FOR UPDATE');
  });

  it('普通成员/管理员退出：只软删本人成员行，不动课题组', async () => {
    const ctx = createService();
    lockTeamOk(ctx);
    ctx.tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ id: 101n, userId: 2n, role: 'admin' }),
    );

    const result = await ctx.service.leaveTeam('7', '2');

    expect(result).toEqual({ left: true, dissolved: false });
    expect(ctx.tx.teamMember.update).toHaveBeenCalledWith({
      where: { id: 101n },
      data: { deleted: 1 },
    });
    expect(ctx.tx.team.update).not.toHaveBeenCalled();
    expect(ctx.tx.teamMember.count).not.toHaveBeenCalled();
  });
});

describe('TeamsService.transferOwner（Issue #77）', () => {
  function setup() {
    const ctx = createService();
    lockTeamOk(ctx);
    return ctx;
  }

  it('非组长操作抛 403；转让给自己抛 400', async () => {
    const ctx = setup();
    ctx.tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ id: 101n, userId: 2n, role: 'member' }),
    );
    await expectBizError(
      ctx.service.transferOwner('7', '2', { newOwnerUserId: '1' }),
      403,
      '仅组长可转让组长身份',
    );

    const ctx2 = setup();
    ctx2.tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ role: 'owner' }),
    );
    await expectBizError(
      ctx2.service.transferOwner('7', '1', { newOwnerUserId: '1' }),
      400,
      '不能将组长转让给自己',
    );
  });

  it('目标不是有效成员抛 404；newOwnerUserId 非数字抛 400', async () => {
    const ctx = setup();
    ctx.tx.teamMember.findFirst
      .mockResolvedValueOnce(buildMember({ role: 'owner' }))
      .mockResolvedValueOnce(null);
    await expectBizError(
      ctx.service.transferOwner('7', '1', { newOwnerUserId: '9' }),
      404,
      '目标用户不是课题组成员',
    );

    const ctx2 = setup();
    ctx2.tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ role: 'owner' }),
    );
    await expectBizError(
      ctx2.service.transferOwner('7', '1', { newOwnerUserId: 'x' }),
      400,
      '新组长用户 ID 必须为正整数字符串',
    );
  });

  it('转让成功：同一事务更新 ownerId、目标升 owner、原组长降 admin', async () => {
    const ctx = setup();
    ctx.tx.teamMember.findFirst
      .mockResolvedValueOnce(buildMember({ role: 'owner' })) // 操作者
      .mockResolvedValueOnce({
        ...buildMember({ id: 101n, userId: 2n, role: 'member' }),
        user: userBrief,
      }); // 目标
    ctx.tx.team.update.mockResolvedValue({});

    const result = await ctx.service.transferOwner('7', '1', {
      newOwnerUserId: '2',
    });

    expect(ctx.tx.team.update).toHaveBeenCalledWith({
      where: { id: 7n },
      data: { ownerId: 2n },
    });
    expect(ctx.tx.teamMember.update).toHaveBeenNthCalledWith(1, {
      where: { id: 100n },
      data: { role: 'admin' },
    });
    expect(ctx.tx.teamMember.update).toHaveBeenNthCalledWith(2, {
      where: { id: 101n },
      data: { role: 'owner' },
    });
    expect(result.role).toBe('owner');
    expect(result.userId).toBe('2');
  });
});

describe('TeamsService.removeMember（Issue #77）', () => {
  function setup() {
    const ctx = createService();
    lockTeamOk(ctx);
    return ctx;
  }

  it('非组长抛 403；移除自己抛 400；移除组长抛 400；目标不存在抛 404', async () => {
    const ctx = setup();
    ctx.tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ id: 101n, userId: 2n, role: 'member' }),
    );
    await expectBizError(
      ctx.service.removeMember('7', '2', '3'),
      403,
      '仅组长可移除成员',
    );

    const ctx2 = setup();
    ctx2.tx.teamMember.findFirst.mockResolvedValue(
      buildMember({ role: 'owner' }),
    );
    await expectBizError(
      ctx2.service.removeMember('7', '1', '1'),
      400,
      '不能移除自己，请使用退出课题组',
    );

    const ctx3 = setup();
    ctx3.tx.teamMember.findFirst
      .mockResolvedValueOnce(buildMember({ role: 'owner' }))
      .mockResolvedValueOnce(
        buildMember({ id: 102n, userId: 3n, role: 'owner' }),
      );
    await expectBizError(
      ctx3.service.removeMember('7', '1', '3'),
      400,
      '不能移除组长',
    );

    const ctx4 = setup();
    ctx4.tx.teamMember.findFirst
      .mockResolvedValueOnce(buildMember({ role: 'owner' }))
      .mockResolvedValueOnce(null);
    await expectBizError(
      ctx4.service.removeMember('7', '1', '9'),
      404,
      '该用户不是课题组成员',
    );
  });

  it('组长移除普通成员：软删目标成员行', async () => {
    const ctx = setup();
    ctx.tx.teamMember.findFirst
      .mockResolvedValueOnce(buildMember({ role: 'owner' }))
      .mockResolvedValueOnce(
        buildMember({ id: 101n, userId: 2n, role: 'member' }),
      );

    const result = await ctx.service.removeMember('7', '1', '2');

    expect(result).toEqual({ removed: true });
    expect(ctx.tx.teamMember.update).toHaveBeenCalledWith({
      where: { id: 101n },
      data: { deleted: 1 },
    });
    expect(ctx.tx.team.update).not.toHaveBeenCalled();
  });
});
