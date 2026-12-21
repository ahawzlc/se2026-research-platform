import { UsersService } from './users.service';
import { PrismaService } from '../prisma/prisma.service';
import { StatsService } from '../activity/analysis/stats.service';
import { DIMENSIONS } from '../activity/analysis/participation';

/** 北京时间今天的 yyyy-MM-dd */
const today = () =>
  new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

/** 北京时间 N 天前、再偏移 hour 小时的时刻（造 activity_log 行用） */
function daysAgo(n: number, hour = 2): Date {
  const startOfToday = new Date(`${today()}T00:00:00+08:00`).getTime();
  return new Date(startOfToday - n * 86_400_000 + hour * 3600_000);
}

function buildUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 2n,
    username: 'lisi',
    nickname: '李四',
    avatar: '',
    email: 'li@example.com',
    passwordHash: 'HASH',
    publicUid: 'U0000000002',
    bio: '',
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
    user: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    friendship: { findFirst: jest.fn(), findMany: jest.fn() },
    teamMember: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    team: { findMany: jest.fn().mockResolvedValue([]) },
    achievement: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    activityLog: {
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([]),
    },
    literatureTag: { groupBy: jest.fn().mockResolvedValue([]) },
    // 画像下钻会批量解析事件指向的对象名称（achievement 已有 count/findMany，不覆盖）
    task: { findMany: jest.fn().mockResolvedValue([]) },
    milestone: { findMany: jest.fn().mockResolvedValue([]) },
    literature: { findMany: jest.fn().mockResolvedValue([]) },
    meeting: { findMany: jest.fn().mockResolvedValue([]) },
    message: { findMany: jest.fn().mockResolvedValue([]) },
    project: { findMany: jest.fn().mockResolvedValue([]) },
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
  return { service, prisma, stats };
}

/**
 * 测试里把「流水」转成 StatsService 产出的有效事件。
 *
 * 画像现在和 footprint 同源，单测只需关心画像自己怎么处理这些事件，
 * 去重 / 有效性判定由 StatsService 自己的测试覆盖。
 */
function asCountedEvents(
  logs: { createdAt: Date; type: string; refType?: string; refId?: bigint }[],
) {
  return logs.map((row, index) => {
    const dimension = DIMENSIONS.find((d) => d.types.includes(row.type));
    return {
      id: String(index + 1),
      userId: '2',
      type: row.type,
      refType: row.refType ?? null,
      refId: row.refId === undefined ? null : String(row.refId),
      createdAt: new Date(row.createdAt.getTime() + 8 * 3600_000)
        .toISOString()
        .slice(0, 19)
        .replace('T', ' '),
      dimension: dimension?.key ?? null,
      originalWeight: '1.00',
      counted: true,
      reason: 'counted',
      countedWeight: 1,
    };
  });
}

function setupPortrait(options: {
  visibility?: string;
  isSelf?: boolean;
  logs?: { createdAt: Date; type: string; refType?: string; refId?: bigint }[];
  tags?: { tag: string; _count: { _all: number } }[];
  selected?: string[];
}) {
  const { service, prisma, stats } = createService();
  prisma.user.findFirst.mockResolvedValue(
    buildUser({
      id: options.isSelf ? 1n : 2n,
      profilePortraitVisibility: options.visibility ?? 'full',
    }),
  );
  prisma.friendship.findMany.mockResolvedValue([]);
  prisma.teamMember.findMany.mockResolvedValue([
    {
      teamId: 7n,
      role: 'member',
      createdAt: new Date('2026-11-01T02:00:00Z'),
      team: { id: 7n, name: '智能感知组' },
    },
  ]);
  prisma.team.findMany.mockResolvedValue([{ id: 7n, name: '智能感知组' }]);
  stats.countedEventsForUser.mockResolvedValue(
    asCountedEvents(options.logs ?? []),
  );
  prisma.literatureTag.groupBy.mockResolvedValue(options.tags ?? []);
  prisma.userProfileTag.findMany.mockResolvedValue(
    (options.selected ?? []).map((tag) => ({ tag })),
  );
  return { service, prisma, stats };
}

describe('UsersService.getProfileSections 个人画像', () => {
  it('他人视角 full：给日方格 + 数字 + 标签明细', async () => {
    const { service } = setupPortrait({
      visibility: 'full',
      logs: [
        { createdAt: daysAgo(0), type: 'task_done' },
        { createdAt: daysAgo(1), type: 'task_done' },
        { createdAt: daysAgo(1), type: 'comment_create' },
      ],
      tags: [{ tag: 'LLM', _count: { _all: 3 } }],
    });

    const portrait = (await service.getProfileSections('1', '2')).portrait!;

    expect(portrait.mode).toBe('full');
    expect(portrait.totalEvents).toBe(3);
    expect(portrait.activeDays).toBe(2);
    // 今天和昨天都活跃 → 连续 2 天
    expect(portrait.streak).toBe(2);
    expect(portrait.tags).toEqual([{ tag: 'LLM', count: 3, selected: false }]);
    // 方格从周一起，整周对齐
    expect(portrait.days.length % 7).toBe(0);
    // 首格必须是周一：只断言 % 7 的话，整体错一天也测不出来
    expect(new Date(`${portrait.days[0].date}T00:00:00Z`).getUTCDay()).toBe(1);
    // 末格覆盖到今天（窗口右端不截断今天）
    expect(portrait.days[portrait.days.length - 1].date >= today()).toBe(true);
    const todayCell = portrait.days.find((day) => day.date === today())!;
    expect(todayCell.count).toBe(1);
    expect(todayCell.counts).toEqual({ task: 1 });
    // 最活跃的一天：昨天有 2 个事件（今天只有 1 个）
    expect(portrait.bestDay).toEqual({
      date: new Date(daysAgo(1).getTime() + 8 * 3600_000)
        .toISOString()
        .slice(0, 10),
      count: 2,
    });
  });

  it('他人视角 coarse：同样的方格形状，但不给任何数字 / 六维 / 统计 / 标签', async () => {
    const { service } = setupPortrait({
      visibility: 'coarse',
      logs: [{ createdAt: daysAgo(0), type: 'task_done' }],
      tags: [{ tag: 'LLM', _count: { _all: 3 } }],
    });

    const portrait = (await service.getProfileSections('1', '2')).portrait!;

    expect(portrait.mode).toBe('coarse');
    expect(portrait.days.length).toBeGreaterThan(0);
    // 每一格都只有 date + level，抓包也拿不到计数
    for (const day of portrait.days) {
      expect(Object.keys(day).sort()).toEqual(['date', 'level']);
    }
    expect(portrait.tags).toEqual([]);
    expect(portrait.totalEvents).toBeUndefined();
    expect(portrait.activeDays).toBeUndefined();
    expect(portrait.streak).toBeUndefined();
    expect(portrait.bestDay).toBeUndefined();
    // 月份标签保留（只是导航坐标）
    expect(portrait.months.length).toBeGreaterThan(0);
  });

  it('他人视角 hidden：整个画像板块不返回', async () => {
    const { service } = setupPortrait({ visibility: 'hidden' });
    const result = await service.getProfileSections('1', '2');
    expect('portrait' in result).toBe(false);
  });

  it('本人视角：三档设置全不影响，恒为 full', async () => {
    for (const visibility of ['full', 'coarse', 'hidden']) {
      const { service } = setupPortrait({
        visibility,
        isSelf: true,
        logs: [{ createdAt: daysAgo(0), type: 'task_done' }],
      });
      const result = await service.getProfileSections('1', '1');
      expect(result.portrait?.mode).toBe('full');
      expect(result.portrait?.totalEvents).toBe(1);
      expect(result.showSettings?.portrait).toBe(visibility);
    }
  });

  it('脏数据（非法可见度）→ 按 hidden 兜底，不 500', async () => {
    const { service } = setupPortrait({ visibility: 'whatever' });
    const result = await service.getProfileSections('1', '2');
    expect('portrait' in result).toBe(false);
  });

  it('没有 activity_log：空热力图，不报错，streak 为 0', async () => {
    const { service } = setupPortrait({ visibility: 'full' });
    const portrait = (await service.getProfileSections('1', '2')).portrait!;
    expect(portrait.totalEvents).toBe(0);
    expect(portrait.activeDays).toBe(0);
    expect(portrait.streak).toBe(0);
    expect(portrait.bestDay).toBeUndefined();
    expect(portrait.days.every((day) => day.level === 0)).toBe(true);
  });

  it('streak：只在昨天活跃也算连上（今天还没动静）', async () => {
    const { service } = setupPortrait({
      visibility: 'full',
      logs: [
        { createdAt: daysAgo(1), type: 'task_done' },
        { createdAt: daysAgo(2), type: 'task_done' },
      ],
    });
    const portrait = (await service.getProfileSections('1', '2')).portrait!;
    expect(portrait.streak).toBe(2);
  });

  it('streak：中间断档就停', async () => {
    const { service } = setupPortrait({
      visibility: 'full',
      logs: [
        { createdAt: daysAgo(0), type: 'task_done' },
        { createdAt: daysAgo(2), type: 'task_done' },
      ],
    });
    const portrait = (await service.getProfileSections('1', '2')).portrait!;
    expect(portrait.streak).toBe(1);
  });

  it('北京时区边界：今天 00:30 的日志落在今天，昨天 23:30 的落在昨天', async () => {
    const { service } = setupPortrait({
      visibility: 'full',
      logs: [
        { createdAt: daysAgo(0, 0.5), type: 'task_done' }, // 今天 00:30
        { createdAt: daysAgo(1, 23.5), type: 'task_done' }, // 昨天 23:30
      ],
    });
    const portrait = (await service.getProfileSections('1', '2')).portrait!;
    expect(portrait.activeDays).toBe(2);
    expect(portrait.days.find((day) => day.date === today())?.count).toBe(1);
  });

  it('窗口：交给 StatsService 的查询下界约 371 天（53 周）', async () => {
    const { service, stats } = setupPortrait({ visibility: 'full' });
    await service.getProfileSections('1', '2');
    const [user, from] = stats.countedEventsForUser.mock.calls[0] as [
      bigint,
      Date,
    ];
    expect(user).toBe(2n);
    expect(from).toBeInstanceOf(Date);
    const ageDays = (Date.now() - from.getTime()) / 86_400_000;
    expect(ageDays).toBeGreaterThan(360);
    expect(ageDays).toBeLessThan(385);
  });

  it('已选标签即使文献删光（计数 0）也展示，且已选排在最前', async () => {
    const { service } = setupPortrait({
      visibility: 'full',
      tags: [{ tag: 'LLM', _count: { _all: 5 } }],
      selected: ['知识图谱'],
    });
    const portrait = (await service.getProfileSections('1', '2')).portrait!;
    expect(portrait.tags[0]).toEqual({
      tag: '知识图谱',
      count: 0,
      selected: true,
    });
    expect(portrait.tags[1]).toEqual({ tag: 'LLM', count: 5, selected: false });
  });
});

describe('UsersService 画像标签自选', () => {
  it('候选：我的文献标签按计数降序 + 预设清单 + 已勾选 + 默认前 6 个', async () => {
    const { service, prisma } = createService();
    prisma.literatureTag.groupBy.mockResolvedValue([
      { tag: 'LLM', _count: { _all: 9 } },
      { tag: 'CSV', _count: { _all: 4 } },
    ]);
    prisma.userProfileTag.findMany.mockResolvedValue([{ tag: 'CSV' }]);

    const result = await service.getProfileTagCandidates('1');

    expect(result.available).toEqual([
      { tag: 'LLM', count: 9 },
      { tag: 'CSV', count: 4 },
    ]);
    expect(result.selected).toEqual(['CSV']);
    expect(result.defaults).toEqual(['LLM', 'CSV']);
    // 预设清单可挑，但不自动填充；已在我的文献标签里的不重复列出
    expect(result.presets).toContain('机器学习');
    expect(result.presets).not.toContain('LLM');
    expect(result.presets).not.toContain('CSV');
    // 只查自己的文献标签
    const groupByCalls = prisma.literatureTag.groupBy.mock.calls as [
      { where: { literature: { uploaderId: bigint } } },
    ][];
    expect(groupByCalls[0][0].where.literature.uploaderId).toBe(1n);
  });

  it('没有任何文献：available 为空，但预设清单仍在（不是空手）', async () => {
    const { service } = createService();
    const result = await service.getProfileTagCandidates('1');
    expect(result.available).toEqual([]);
    expect(result.defaults).toEqual([]);
    expect(result.presets.length).toBeGreaterThan(0);
  });

  it('保存：全量覆盖（旧的软删、新的按顺序 upsert）', async () => {
    const { service, prisma } = createService();

    await service.updateProfileTags('1', ['LLM', 'CSV']);

    expect(prisma.userProfileTag.updateMany).toHaveBeenCalledWith({
      where: { userId: 1n, deleted: 0 },
      data: { deleted: 1 },
    });
    expect(prisma.userProfileTag.upsert).toHaveBeenCalledTimes(2);
    const upsertCalls = prisma.userProfileTag.upsert.mock.calls as [
      {
        where: unknown;
        create: { tag: string; sortOrder: number };
        update: unknown;
      },
    ][];
    expect(upsertCalls[0][0]).toMatchObject({
      where: { userId_tag: { userId: 1n, tag: 'LLM' } },
      create: { userId: 1n, tag: 'LLM', sortOrder: 0 },
      update: { deleted: 0, sortOrder: 0 },
    });
    expect(upsertCalls[1][0]).toMatchObject({
      create: { tag: 'CSV', sortOrder: 1 },
    });
  });

  it('保存：去空白 / 去重 / 保序', async () => {
    const { service, prisma } = createService();
    await service.updateProfileTags('1', [' LLM ', 'CSV', 'LLM', '   ']);
    expect(prisma.userProfileTag.upsert).toHaveBeenCalledTimes(2);
    expect(
      prisma.userProfileTag.upsert.mock.calls.map(
        (call: [{ create: { tag: string } }]) => call[0].create.tag,
      ),
    ).toEqual(['LLM', 'CSV']);
  });

  it('保存：超过 12 个 → 400 且不写库', async () => {
    const { service, prisma } = createService();
    const tooMany = Array.from({ length: 13 }, (_, i) => `tag${i}`);
    await expect(service.updateProfileTags('1', tooMany)).rejects.toMatchObject(
      { code: 400 },
    );
    expect(prisma.userProfileTag.updateMany).not.toHaveBeenCalled();
  });

  it('保存：自定义标签超长（>50）→ 400 且不写库', async () => {
    const { service, prisma } = createService();
    await expect(
      service.updateProfileTags('1', ['x'.repeat(51)]),
    ).rejects.toMatchObject({ code: 400 });
    expect(prisma.userProfileTag.updateMany).not.toHaveBeenCalled();
  });

  it('保存：自定义标签（不在文献里）也能存', async () => {
    const { service, prisma } = createService();
    await service.updateProfileTags('1', ['图神经网络']);
    expect(prisma.userProfileTag.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { userId: 1n, tag: '图神经网络', sortOrder: 0 },
      }),
    );
  });

  it('保存空数组：全部取消（仍是覆盖语义）', async () => {
    const { service, prisma } = createService();
    await service.updateProfileTags('1', []);
    expect(prisma.userProfileTag.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.userProfileTag.upsert).not.toHaveBeenCalled();
  });

  // ------------------------------------------------------------ 按日下钻
  describe('按日下钻 getProfilePortraitDay', () => {
    /** 在某一天的北京时间 10 点造一条流水 */
    const at = (date: string, type: string) => ({
      id: 1n,
      userId: 2n,
      type,
      refType: 'task',
      refId: 5n,
      weight: { toString: () => '1.00' },
      createdAt: new Date(`${date}T10:00:00+08:00`),
    });

    function setupDay(options: {
      visibility?: string;
      isSelf?: boolean;
      rows?: ReturnType<typeof at>[];
    }) {
      const { service, prisma, stats } = setupPortrait({
        visibility: options.visibility,
        isSelf: options.isSelf,
      });
      stats.countedEventsForUser.mockResolvedValue(
        (options.rows ?? []).map((row, index) => ({
          id: String(index + 1),
          userId: '2',
          type: row.type,
          refType: row.refType,
          refId: String(row.refId),
          createdAt: new Date(row.createdAt.getTime() + 8 * 3600_000)
            .toISOString()
            .slice(0, 19)
            .replace('T', ' '),
          dimension:
            DIMENSIONS.find((d) => d.types.includes(row.type))?.key ?? null,
          originalWeight: '1.00',
          counted: true,
          reason: 'counted',
          countedWeight: 1,
        })),
      );
      prisma.task.findMany.mockResolvedValue([
        { id: 5n, title: '写实验报告', projectId: 9n },
      ]);
      prisma.project.findMany.mockResolvedValue([{ id: 9n, name: '感知项目' }]);
      prisma.message.findMany.mockResolvedValue([]);
      prisma.literature.findMany.mockResolvedValue([]);
      prisma.meeting.findMany.mockResolvedValue([]);
      prisma.achievement.findMany.mockResolvedValue([]);
      prisma.milestone.findMany.mockResolvedValue([]);
      return { service, prisma, stats };
    }

    it('本人视角：返回逐条事件（类型 + 标题 + 项目名 + 时间）', async () => {
      const { service } = setupDay({
        isSelf: true,
        rows: [at('2026-12-16', 'task_create'), at('2026-12-16', 'task_done')],
      });

      const detail = await service.getProfilePortraitDay(
        '1',
        '1',
        '2026-12-16',
      );

      expect(detail.date).toBe('2026-12-16');
      expect(detail.count).toBe(2);
      expect(detail.counts).toEqual({ task: 2 });
      expect(detail.events).toHaveLength(2);
      expect(detail.events[0]).toEqual({
        at: '2026-12-16 10:00:00',
        type: 'task_create',
        dimension: 'task',
        title: '写实验报告',
        projectName: '感知项目',
      });
    });

    it('他人视角 coarse：只给六维计数，逐条事件为空', async () => {
      const { service } = setupDay({
        visibility: 'coarse',
        rows: [at('2026-12-16', 'task_done')],
      });

      const detail = await service.getProfilePortraitDay(
        '1',
        '2',
        '2026-12-16',
      );

      expect(detail.counts).toEqual({ task: 1 });
      // 关键：即使库里有行，也不返回任何逐条事件
      expect(detail.events).toEqual([]);
    });

    it('他人视角 hidden：直接拒绝，不查流水', async () => {
      const { service, prisma } = setupDay({ visibility: 'hidden' });

      await expect(
        service.getProfilePortraitDay('1', '2', '2026-12-16'),
      ).rejects.toMatchObject({ code: 403 });
      expect(prisma.activityLog.findMany).not.toHaveBeenCalled();
    });

    it('日期非法（不存在的日子）→ 400', async () => {
      const { service } = setupDay({ isSelf: true });
      await expect(
        service.getProfilePortraitDay('1', '1', '2026-02-30'),
      ).rejects.toMatchObject({ code: 400 });
    });

    it('用户不存在 → 404', async () => {
      const { service } = setupDay({ isSelf: true });
      await expect(
        service.getProfilePortraitDay('1', 'abc', '2026-12-16'),
      ).rejects.toMatchObject({ code: 404 });
    });

    it('当天没有流水：返回 0 与空事件，而不是报错', async () => {
      const { service } = setupDay({ isSelf: true, rows: [] });
      const detail = await service.getProfilePortraitDay(
        '1',
        '1',
        '2026-12-16',
      );
      expect(detail).toEqual({
        date: '2026-12-16',
        count: 0,
        counts: {},
        events: [],
      });
    });

    it('没有加入任何课题组：不查流水，直接返回 0', async () => {
      const { service, prisma } = setupDay({ isSelf: true });
      prisma.teamMember.findMany.mockResolvedValue([]);
      const detail = await service.getProfilePortraitDay(
        '1',
        '1',
        '2026-12-16',
      );
      expect(detail.count).toBe(0);
      expect(prisma.activityLog.findMany).not.toHaveBeenCalled();
    });

    it('查询范围限定为当天北京时间 24 小时', async () => {
      const { service, stats } = setupDay({
        isSelf: true,
        rows: [at('2026-12-16', 'task_done')],
      });

      await service.getProfilePortraitDay('1', '1', '2026-12-16');

      const [user, from, to] = stats.countedEventsForUser.mock.calls[0] as [
        bigint,
        Date,
        Date,
      ];
      expect(user).toBe(1n);
      // 北京时间 12-16 覆盖 [12-15 16:00 UTC, 12-16 16:00 UTC)
      expect(from.toISOString()).toBe('2026-12-15T16:00:00.000Z');
      expect(to.toISOString()).toBe('2026-12-16T16:00:00.000Z');
    });
  });
});
