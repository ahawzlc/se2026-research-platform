import { AchievementsService } from './achievements.service';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityService } from '../activity/activity.service';
import { ApprovalsService } from '../approvals/approvals.service';

/** 成果行快照 */
interface AchievementRow {
  id: bigint;
  projectId: bigint;
  type: string;
  title: string;
  description: string | null;
  approvalStatus: string;
  fileId: bigint | null;
  createdAt: Date;
  updatedAt: Date;
  deleted: number;
  project: { name: string };
  file: { originalName: string; url: string | null; size: bigint } | null;
  members: Array<{
    userId: bigint;
    contributionNote: string | null;
    user: {
      username: string;
      nickname: string;
      avatar: string;
      email: string;
    };
  }>;
}

function buildAchievement(
  overrides: Partial<AchievementRow> = {},
): AchievementRow {
  return {
    id: 9n,
    projectId: 3n,
    type: 'paper',
    title: '深度学习综述',
    description: '论文正文',
    approvalStatus: 'none',
    fileId: null,
    createdAt: new Date('2026-11-09T02:00:00Z'),
    updatedAt: new Date('2026-11-09T02:00:00Z'),
    deleted: 0,
    project: { name: '智能感知实验平台' },
    file: null,
    members: [],
    ...overrides,
  };
}

function createService() {
  const tx = {
    achievement: {
      create: jest.fn<Promise<AchievementRow>, [unknown]>(),
    },
    achievementMember: {
      createMany: jest.fn<Promise<{ count: number }>, [unknown]>(),
    },
    activityLog: {
      count: jest.fn<Promise<number>, [unknown]>(),
    },
  };
  const prisma = {
    achievement: {
      create: jest.fn<Promise<AchievementRow>, [unknown]>(),
      findFirst: jest.fn<Promise<AchievementRow | null>, [unknown]>(),
      findMany: jest.fn<Promise<AchievementRow[]>, [unknown]>(),
      count: jest.fn<Promise<number>, [unknown]>(),
      update: jest.fn<Promise<AchievementRow>, [unknown]>(),
    },
    achievementMember: {
      createMany: jest.fn<Promise<{ count: number }>, [unknown]>(),
    },
    project: {
      findFirst: jest.fn<
        Promise<{ id: bigint; teamId: bigint } | null>,
        [unknown]
      >(),
    },
    file: {
      findFirst: jest.fn<Promise<{ id: bigint } | null>, [unknown]>(),
    },
    teamMember: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      // 两种用法：validateMembers 读 userId，listUserTeamIds 读 teamId
      findMany: jest.fn<
        Promise<Array<Partial<{ userId: bigint; teamId: bigint }>>>,
        [unknown]
      >(),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const activity = {
    recordInTransaction: jest.fn<Promise<void>, [unknown, unknown]>(),
    recordOnce: jest.fn<Promise<boolean>, [unknown, unknown]>(),
    revoke: jest.fn<Promise<boolean>, [unknown, unknown]>(),
    record: jest.fn<Promise<void>, [unknown]>(),
  };
  const approvals = {
    createInTransaction: jest.fn<Promise<void>, [unknown, unknown]>(),
  };
  const service = new AchievementsService(
    prisma as unknown as PrismaService,
    activity as unknown as ActivityService,
    approvals as unknown as ApprovalsService,
  );
  return { service, prisma, tx, activity, approvals };
}

async function expectBizError(
  promise: Promise<unknown>,
  code: number,
  message: string,
) {
  await expect(promise).rejects.toMatchObject({ code, message });
}

describe('AchievementsService.create', () => {
  it('项目不存在 → 404', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue(null);
    await expectBizError(
      service.create('1', {
        projectId: '99',
        type: 'paper',
        title: '论文',
      }),
      404,
      '项目不存在',
    );
  });

  it('参与人不是本组成员 → 400', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    prisma.teamMember.findMany.mockResolvedValue([{ userId: 1n }]);
    await expectBizError(
      service.create('1', {
        projectId: '3',
        type: 'paper',
        title: '论文',
        members: [{ userId: '1' }, { userId: '2' }],
      }),
      400,
      '参与人必须是本课题组成员',
    );
  });

  it('创建成功：写 achievement + 成员 + achievement_submit 埋点', async () => {
    const { service, prisma, tx, activity } = createService();
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    prisma.teamMember.findMany.mockResolvedValue([
      { userId: 1n },
      { userId: 2n },
    ]);
    tx.achievement.create.mockResolvedValue(buildAchievement());
    prisma.achievement.findFirst.mockResolvedValue(
      buildAchievement({
        members: [
          {
            userId: 1n,
            contributionNote: '负责主体写作',
            user: {
              username: 'user1',
              nickname: '用户1',
              avatar: '',
              email: 'u1@example.com',
            },
          },
        ],
      }),
    );

    const result = await service.create('1', {
      projectId: '3',
      type: 'paper',
      title: '深度学习综述',
      description: '论文正文',
      members: [
        { userId: '1', contributionNote: '负责主体写作' },
        { userId: '2' },
      ],
    });

    expect(result.id).toBe('9');
    expect(result.type).toBe('paper');
    expect(result.members).toHaveLength(1);
    expect(result.members[0].contributionNote).toBe('负责主体写作');

    expect(tx.achievement.create).toHaveBeenCalledWith({
      data: {
        projectId: 3n,
        type: 'paper',
        title: '深度学习综述',
        description: '论文正文',
        fileId: null,
      },
    });
    expect(tx.achievementMember.createMany).toHaveBeenCalledWith({
      data: [
        { achievementId: 9n, userId: 1n, contributionNote: '负责主体写作' },
        { achievementId: 9n, userId: 2n, contributionNote: null },
      ],
    });
    expect(activity.recordInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        userId: '1',
        type: 'achievement_submit',
        refType: 'achievement',
        refId: 9n,
      }),
    );
  });

  it('参与人最多 50 人', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    await expectBizError(
      service.create('1', {
        projectId: '3',
        type: 'paper',
        title: '论文',
        members: Array.from({ length: 51 }, (_, i) => ({
          userId: String(i + 1),
        })),
      }),
      400,
      '参与人最多 50 人',
    );
  });
});

describe('AchievementsService.remove', () => {
  it('逻辑删除成果，不撤销埋点', async () => {
    const { service, prisma, activity } = createService();
    prisma.achievement.findFirst.mockResolvedValue(buildAchievement());
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    prisma.achievement.update.mockResolvedValue(
      buildAchievement({ deleted: 1 }),
    );

    await service.remove('1', '9');

    expect(prisma.achievement.update).toHaveBeenCalledWith({
      where: { id: 9n },
      data: { deleted: 1 },
    });
    expect(activity.revoke).not.toHaveBeenCalled();
  });
});

describe('AchievementsService.list', () => {
  it('无课题组返回空列表', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([]);
    const result = await service.list('1', { page: 1, size: 10 });
    expect(result).toEqual({ list: [], total: 0, page: 1, size: 10 });
  });
});

describe('AchievementsService.create 的上报审批接缝（卡 A-3）', () => {
  function mockCreator(prisma: ReturnType<typeof createService>['prisma']) {
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });
    prisma.teamMember.findMany.mockResolvedValue([]);
  }

  it('不勾审批：与历史行为一致，approvalStatus 不写入（走默认 none），不建审批单', async () => {
    const { service, prisma, tx, approvals } = createService();
    mockCreator(prisma);
    tx.achievement.create.mockResolvedValue(buildAchievement());
    prisma.achievement.findFirst.mockResolvedValue(buildAchievement());

    const result = await service.create('1', {
      projectId: '3',
      type: 'paper',
      title: '深度学习综述',
    });

    expect(result.approvalStatus).toBe('none');
    const createCalls = tx.achievement.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(createCalls[0][0].data.approvalStatus).toBeUndefined();
    expect(approvals.createInTransaction).not.toHaveBeenCalled();
  });

  it('勾审批：成果以 pending 落库，审批单同事务创建（achievement_report）', async () => {
    const { service, prisma, tx, approvals, activity } = createService();
    mockCreator(prisma);
    tx.achievement.create.mockResolvedValue(
      buildAchievement({ approvalStatus: 'pending' }),
    );
    prisma.achievement.findFirst.mockResolvedValue(
      buildAchievement({ approvalStatus: 'pending' }),
    );

    const result = await service.create('1', {
      projectId: '3',
      type: 'paper',
      title: '深度学习综述',
      submitApproval: true,
      approverId: '2',
    });

    expect(result.approvalStatus).toBe('pending');
    const createCalls = tx.achievement.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(createCalls[0][0].data.approvalStatus).toBe('pending');
    const approvalCalls = approvals.createInTransaction.mock
      .calls as unknown as Array<[unknown, Record<string, unknown>]>;
    expect(approvalCalls[0][1]).toEqual({
      type: 'achievement_report',
      refId: 9n,
      title: '深度学习综述',
      teamId: 7n,
      applicantId: 1n,
      approverId: 2n,
    });
    // 埋点仍随创建写入（参与度由统计口径按 approvalStatus 过滤）
    expect(activity.recordInTransaction).toHaveBeenCalledTimes(1);
  });

  it('勾审批但没给审批人 → 400，成果不落库', async () => {
    const { service, prisma, tx, approvals } = createService();
    mockCreator(prisma);

    await expectBizError(
      service.create('1', {
        projectId: '3',
        type: 'paper',
        title: '深度学习综述',
        submitApproval: true,
      }),
      400,
      '提交审批时必须指定审批人',
    );
    expect(tx.achievement.create).not.toHaveBeenCalled();
    expect(approvals.createInTransaction).not.toHaveBeenCalled();
  });

  it('审批人资格不合格（审批服务抛 400）→ 整体回滚', async () => {
    const { service, prisma, tx, approvals } = createService();
    mockCreator(prisma);
    tx.achievement.create.mockResolvedValue(
      buildAchievement({ approvalStatus: 'pending' }),
    );
    approvals.createInTransaction.mockRejectedValue({
      code: 400,
      message: '审批人不能是申请人本人',
    });

    await expectBizError(
      service.create('1', {
        projectId: '3',
        type: 'paper',
        title: '深度学习综述',
        submitApproval: true,
        approverId: '1',
      }),
      400,
      '审批人不能是申请人本人',
    );
    // 事务整体失败：埋点也不会留下
    expect(tx.achievement.create).toHaveBeenCalledTimes(1);
    expect(prisma.achievementMember.createMany).not.toHaveBeenCalled();
  });
});

describe('AchievementsService.remove 的在途审批拦截（卡 A-3）', () => {
  it('待审核中的成果不能删 → 409，逻辑删除不执行', async () => {
    const { service, prisma } = createService();
    prisma.achievement.findFirst.mockResolvedValue(
      buildAchievement({ approvalStatus: 'pending' }),
    );
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });

    await expectBizError(
      service.remove('1', '9'),
      409,
      '成果正在审核中，暂不能删除',
    );
    expect(prisma.achievement.update).not.toHaveBeenCalled();
  });
});

describe('AchievementsService.list 的审批状态筛选（卡 A-3）', () => {
  it('approvalStatus 条件进入 where', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    prisma.achievement.count.mockResolvedValue(0);
    prisma.achievement.findMany.mockResolvedValue([]);

    await service.list('1', {
      page: 1,
      size: 10,
      approvalStatus: 'rejected',
    });

    const whereCalls = prisma.achievement.count.mock.calls as unknown as Array<
      [{ where: Record<string, unknown> }]
    >;
    expect(whereCalls[0][0].where.approvalStatus).toBe('rejected');
  });
});

describe('AchievementsService.list 的名称关键词筛选（Issue #139）', () => {
  it('keyword 进入 where：按成果名称模糊匹配，count 与 findMany 同口径', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    prisma.achievement.count.mockResolvedValue(0);
    prisma.achievement.findMany.mockResolvedValue([]);

    await service.list('1', { page: 2, size: 5, keyword: '综述' });

    const where = {
      deleted: 0,
      project: { teamId: { in: [7n] }, deleted: 0 },
      title: { contains: '综述' },
    };
    expect(prisma.achievement.count).toHaveBeenCalledWith({ where });
    expect(prisma.achievement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 5, take: 5 }),
    );
  });

  it('keyword 与 projectId、approvalStatus 可以叠加', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    prisma.achievement.count.mockResolvedValue(0);
    prisma.achievement.findMany.mockResolvedValue([]);

    await service.list('1', {
      projectId: '3',
      approvalStatus: 'approved',
      keyword: '综述',
    });

    expect(prisma.achievement.count).toHaveBeenCalledWith({
      where: {
        deleted: 0,
        project: { teamId: { in: [7n] }, deleted: 0 },
        projectId: 3n,
        approvalStatus: 'approved',
        title: { contains: '综述' },
      },
    });
  });

  it('不传 keyword 时不带标题条件', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    prisma.achievement.count.mockResolvedValue(0);
    prisma.achievement.findMany.mockResolvedValue([]);

    await service.list('1', {});

    const whereCalls = prisma.achievement.count.mock.calls as unknown as Array<
      [{ where: Record<string, unknown> }]
    >;
    expect(whereCalls[0][0].where).not.toHaveProperty('title');
  });
});
