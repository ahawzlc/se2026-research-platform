import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';
import { StatsService } from '../activity/analysis/stats.service';

/** user 表一行快照 */
function buildUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 1n,
    username: 'zhangsan',
    nickname: '张三',
    avatar: '',
    email: 'zhang@example.com',
    passwordHash: 'HASH',
    publicUid: 'U0000000001',
    bio: '你好',
    profileVisibility: 'public',
    profileShowTeams: 1,
    profileShowAchievements: 1,
    profileShowStats: 1,
    profilePortraitVisibility: 'full',
    createdAt: new Date('2026-11-23T02:00:00Z'),
    updatedAt: new Date('2026-11-23T02:00:00Z'),
    deleted: 0,
    ...overrides,
  };
}

function createService() {
  const prisma = {
    user: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    friendship: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    // Issue #79：无关用户字段收敛需要查同组关系；默认「无同组」
    teamMember: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    team: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    achievement: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    activityLog: {
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([]),
    },
    literatureTag: {
      groupBy: jest.fn().mockResolvedValue([]),
    },
    userProfileTag: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      upsert: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  // 事务内的 tx 就是同一个 mock 对象；单独赋值，避免对象字面量里自引用导致隐式 any
  prisma.$transaction.mockImplementation(
    async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma),
  );
  const stats = { countedEventsForUser: jest.fn().mockResolvedValue([]) };
  const service = new UsersService(
    prisma as unknown as PrismaService,
    stats as unknown as StatsService,
  );
  return { service, prisma };
}

async function expectBizError(
  promise: Promise<unknown>,
  code: number,
  message: string,
) {
  await expect(promise).rejects.toMatchObject({ code, message });
}

describe('UsersService.updateMyProfile', () => {
  it('只改传入的字段（不改 UID / 用户名）', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.user.update.mockResolvedValue(
      buildUser({ nickname: '新昵称', bio: '新简介' }),
    );

    const result = await service.updateMyProfile('1', {
      nickname: '新昵称',
      bio: '新简介',
    });

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 1n },
      data: { nickname: '新昵称', bio: '新简介' },
    });
    expect(result.nickname).toBe('新昵称');
  });

  it('一个字段都没传 → 400', async () => {
    const { service, prisma } = createService();
    await expectBizError(
      service.updateMyProfile('1', {}),
      400,
      '请至少提供要修改的字段',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('可见范围被透传', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.user.update.mockResolvedValue(
      buildUser({ profileVisibility: 'private' }),
    );

    const result = await service.updateMyProfile('1', {
      profileVisibility: 'private',
    });

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 1n },
      data: { profileVisibility: 'private' },
    });
    expect(result.profileVisibility).toBe('private');
  });

  it('三个板块展示开关被透传（Issue #132）', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    prisma.user.update.mockResolvedValue(
      buildUser({
        profileShowTeams: 0,
        profileShowAchievements: 1,
        profileShowStats: 0,
      }),
    );

    const result = await service.updateMyProfile('1', {
      profileShowTeams: 0,
      profileShowAchievements: 1,
      profileShowStats: 0,
    });

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 1n },
      data: {
        profileShowTeams: 0,
        profileShowAchievements: 1,
        profileShowStats: 0,
      },
    });
    expect(result.profileShowTeams).toBe(0);
    expect(result.profileShowAchievements).toBe(1);
    expect(result.profileShowStats).toBe(0);
  });

  it('板块开关非 0/1 → 400 且不写库', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser());
    await expectBizError(
      service.updateMyProfile('1', { profileShowTeams: 2 } as never),
      400,
      'profileShowTeams 只能是 0 或 1',
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});

describe('UsersService 可见范围判定', () => {
  it('public：任何登录用户可看', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, profileVisibility: 'public' }),
    );
    prisma.friendship.findMany.mockResolvedValue([]);

    const result = await service.profileById('1', '2');
    expect(result.id).toBe('2');
    expect(result.relation).toBe('none');
  });

  it('private：非本人看不到 → 403', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, profileVisibility: 'private' }),
    );
    await expectBizError(
      service.profileById('1', '2'),
      403,
      '该用户的主页不可见',
    );
  });

  it('friends：非好友看不到 → 403', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, profileVisibility: 'friends' }),
    );
    prisma.friendship.findFirst.mockResolvedValue(null); // 非好友

    await expectBizError(
      service.profileById('1', '2'),
      403,
      '该用户的主页仅好友可见',
    );
  });

  it('friends：是好友则可看', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, profileVisibility: 'friends' }),
    );
    prisma.friendship.findFirst.mockResolvedValue({ id: 50n }); // accepted
    prisma.friendship.findMany.mockResolvedValue([
      { requesterId: 1n, addresseeId: 2n, status: 'accepted' },
    ]);

    const result = await service.profileById('1', '2');
    expect(result.id).toBe('2');
    expect(result.relation).toBe('friends');
  });

  it('private：本人可看自己', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 1n, profileVisibility: 'private' }),
    );
    prisma.friendship.findMany.mockResolvedValue([]);

    const result = await service.myProfile('1');
    expect(result.isSelf).toBe(true);
  });
});

describe('UsersService 关系判定', () => {
  it('我申请了对方 → pending_sent', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, profileVisibility: 'public' }),
    );
    prisma.friendship.findMany.mockResolvedValue([
      { requesterId: 1n, addresseeId: 2n, status: 'pending' },
    ]);

    const result = await service.profileById('1', '2');
    expect(result.relation).toBe('pending_sent');
  });

  it('对方申请了我 → pending_received', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, profileVisibility: 'public' }),
    );
    prisma.friendship.findMany.mockResolvedValue([
      { requesterId: 2n, addresseeId: 1n, status: 'pending' },
    ]);

    const result = await service.profileById('1', '2');
    expect(result.relation).toBe('pending_received');
  });
});

describe('UsersService.profileByUid', () => {
  it('UID 大小写不敏感', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, publicUid: 'U0000000002' }),
    );
    prisma.friendship.findMany.mockResolvedValue([]);

    await service.profileByUid('1', 'u0000000002');
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { publicUid: 'U0000000002', deleted: 0 },
    });
  });

  it('小写 UID 入参不报格式错（DTO 用 [Uu] 兼容，归一化在 service 层）', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, publicUid: 'U0000000002' }),
    );
    prisma.friendship.findMany.mockResolvedValue([]);

    const result = await service.profileByUid('1', 'u0000000002');
    expect(result.id).toBe('2');
  });

  it('UID 不存在 → 404', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(null);
    await expectBizError(
      service.profileByUid('1', 'U0000000999'),
      404,
      '该 UID 不存在',
    );
  });
});

describe('UsersService.allocatePublicUid', () => {
  it('生成的 UID 形如 U + 10 位数字', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(null);

    const uid = await service.allocatePublicUid();
    expect(uid).toMatch(/^U\d{10}$/);
  });

  it('冲突时重试', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst
      .mockResolvedValueOnce({ id: 1n }) // 第一次冲突
      .mockResolvedValueOnce(null);

    const uid = await service.allocatePublicUid();
    expect(uid).toMatch(/^U\d{10}$/);
    expect(prisma.user.findFirst).toHaveBeenCalledTimes(2);
  });
});

describe('UsersService 无关用户字段收敛（Issue #79）', () => {
  it('陌生人看 public 主页：不返回 bio / createdAt / profileVisibility', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, bio: '我是目标用户的简介' }),
    );
    prisma.friendship.findMany.mockResolvedValue([]);
    prisma.teamMember.findMany.mockResolvedValue([]);

    const result = await service.profileById('1', '2');
    expect(result.id).toBe('2');
    expect(result.nickname).toBe('张三');
    expect(result.publicUid).toBe('U0000000001');
    expect(result.relation).toBe('none');
    expect('bio' in result).toBe(false);
    expect('createdAt' in result).toBe(false);
    expect('profileVisibility' in result).toBe(false);
    expect(JSON.stringify(result)).not.toContain('我是目标用户的简介');
  });

  it('好友看 public 主页：返回完整资料（含 bio 与注册时间）', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser({ id: 2n }));
    prisma.friendship.findMany.mockResolvedValue([
      { requesterId: 1n, addresseeId: 2n, status: 'accepted' },
    ]);

    const result = await service.profileById('1', '2');
    expect(result.relation).toBe('friends');
    expect('bio' in result).toBe(true);
    expect('createdAt' in result).toBe(true);
    // 好友路径不需要再查同组关系
    expect(prisma.teamMember.findMany).not.toHaveBeenCalled();
  });

  it('同有效课题组的非好友：返回完整资料', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser({ id: 2n }));
    prisma.friendship.findMany.mockResolvedValue([]);
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    prisma.teamMember.findFirst.mockResolvedValue({ id: 900n });

    const result = await service.profileById('1', '2');
    expect(result.relation).toBe('none');
    expect('bio' in result).toBe(true);
    expect('createdAt' in result).toBe(true);
  });

  it('曾同组但共享的组均已解散：仍按陌生人精简', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser({ id: 2n }));
    prisma.friendship.findMany.mockResolvedValue([]);
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    // team.deleted = 1 时带 team: { deleted: 0 } 条件的查询命不中
    prisma.teamMember.findFirst.mockResolvedValue(null);

    const result = await service.profileById('1', '2');
    expect('bio' in result).toBe(false);
  });

  it('申请中（pending）不算好友：精简', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser({ id: 2n }));
    prisma.friendship.findMany.mockResolvedValue([
      { requesterId: 1n, addresseeId: 2n, status: 'pending' },
    ]);

    const result = await service.profileById('1', '2');
    expect(result.relation).toBe('pending_sent');
    expect('bio' in result).toBe(false);
  });

  it('by-uid 查陌生人：同样精简（加好友入口只需要基础字段）', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, publicUid: 'U0000000002' }),
    );
    prisma.friendship.findMany.mockResolvedValue([]);

    const result = await service.profileByUid('1', 'U0000000002');
    expect(result.id).toBe('2');
    expect('bio' in result).toBe(false);
    expect('createdAt' in result).toBe(false);
  });

  it('他人视角不返回板块展示开关', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(buildUser({ id: 2n }));
    prisma.friendship.findMany.mockResolvedValue([]);

    const result = await service.profileById('1', '2');
    expect('profileShowTeams' in result).toBe(false);
    expect('profileShowAchievements' in result).toBe(false);
    expect('profileShowStats' in result).toBe(false);
  });
});

describe('UsersService.getProfileSections（Issue #132）', () => {
  it('本人视角：返回三板块全量与开关设置', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({
        id: 1n,
        profileShowTeams: 1,
        profileShowAchievements: 0,
        profileShowStats: 1,
      }),
    );
    prisma.teamMember.findMany.mockResolvedValue([
      {
        role: 'owner',
        createdAt: new Date('2026-11-01T02:00:00Z'),
        team: { id: 7n, name: '智能感知组' },
      },
    ]);
    prisma.achievement.count.mockResolvedValue(2);
    prisma.achievement.findMany.mockResolvedValue([
      {
        id: 9n,
        title: '论文A',
        type: 'paper',
        approvalStatus: 'approved',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        project: { name: '项目A' },
      },
    ]);
    prisma.team.findMany.mockResolvedValue([{ id: 7n, name: '智能感知组' }]);
    prisma.activityLog.groupBy.mockResolvedValue([
      { teamId: 7n, type: 'task_done', _count: { _all: 2 } },
      { teamId: 7n, type: 'comment_create', _count: { _all: 1 } },
    ]);
    prisma.activityLog.findMany.mockResolvedValue([
      { createdAt: new Date('2026-12-01T00:00:00Z') },
      { createdAt: new Date('2026-12-01T03:00:00Z') },
      { createdAt: new Date('2026-12-02T00:00:00Z') },
    ]);

    const result = await service.getProfileSections('1', '1');

    expect(result.showSettings).toEqual({
      teams: true,
      achievements: false,
      stats: true,
      portrait: 'full',
    });
    expect(result.teams).toEqual([
      {
        id: '7',
        name: '智能感知组',
        role: 'owner',
        joinedAt: '2026-11-01 10:00:00',
      },
    ]);
    expect(result.achievements).toEqual({
      total: 2,
      list: [
        {
          id: '9',
          title: '论文A',
          type: 'paper',
          projectName: '项目A',
          approvalStatus: 'approved',
          createdAt: '2026-12-01 08:00:00',
        },
      ],
    });
    expect(result.stats?.totalEvents).toBe(3);
    expect(result.stats?.activeDays).toBe(2);
    expect(result.stats?.dimensions).toHaveLength(6);
    expect(
      result.stats?.dimensions.find((item) => item.key === 'task')?.count,
    ).toBe(2);
    expect(
      result.stats?.dimensions.find((item) => item.key === 'discussion')?.count,
    ).toBe(1);
    expect(result.stats?.teams).toEqual([{ name: '智能感知组', count: 3 }]);
  });

  it('他人视角：开关为 0 的板块不返回（也不查该板块数据）', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({
        id: 2n,
        profileVisibility: 'public',
        profileShowTeams: 1,
        profileShowAchievements: 0,
        profileShowStats: 1,
      }),
    );
    prisma.friendship.findMany.mockResolvedValue([]);

    const result = await service.getProfileSections('1', '2');

    expect(result.showSettings).toBeUndefined();
    expect('teams' in result).toBe(true);
    expect('achievements' in result).toBe(false);
    expect('stats' in result).toBe(true);
    expect(prisma.achievement.findMany).not.toHaveBeenCalled();
    expect(prisma.achievement.count).not.toHaveBeenCalled();
  });

  it('private：他人访问 403', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, profileVisibility: 'private' }),
    );
    await expectBizError(
      service.getProfileSections('1', '2'),
      403,
      '该用户的主页不可见',
    );
  });

  it('friends：非好友访问 403', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(
      buildUser({ id: 2n, profileVisibility: 'friends' }),
    );
    prisma.friendship.findFirst.mockResolvedValue(null);
    await expectBizError(
      service.getProfileSections('1', '2'),
      403,
      '该用户的主页仅好友可见',
    );
  });
});
