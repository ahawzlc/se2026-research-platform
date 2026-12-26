import { ProjectsService } from './projects.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApprovalsService } from '../approvals/approvals.service';

function createService() {
  const tx = {
    project: {
      create: jest.fn<Promise<unknown>, [unknown]>(),
    },
    projectMember: {
      create: jest.fn<Promise<unknown>, [unknown]>(),
    },
  };
  const prisma = {
    project: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
      count: jest.fn<Promise<number>, [unknown]>(),
      create: jest.fn<Promise<unknown>, [unknown]>(),
      update: jest.fn<Promise<unknown>, [unknown]>(),
    },
    teamMember: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    projectMember: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
      create: jest.fn<Promise<unknown>, [unknown]>(),
      update: jest.fn<Promise<unknown>, [unknown]>(),
      count: jest.fn<Promise<number>, [unknown]>(),
    },
    milestone: {
      groupBy: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    task: {
      groupBy: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const approvals = {
    createInTransaction: jest.fn<Promise<void>, [unknown, unknown]>(),
  };
  const service = new ProjectsService(
    prisma as unknown as PrismaService,
    approvals as unknown as ApprovalsService,
  );
  return { service, prisma, tx, approvals };
}

/** 打通操作者（user 1）是课题组 7 的成员 */
function mockCallerIsMember(
  prisma: ReturnType<typeof createService>['prisma'],
) {
  prisma.teamMember.findFirst.mockResolvedValue({
    teamId: 7n,
    userId: 1n,
    role: 'owner',
  });
}

/** 打通 toProjectItem 的聚合查询（成员数 / 里程碑分组 / 任务分组） */
function mockProjectAggregates(
  prisma: ReturnType<typeof createService>['prisma'],
  row: Record<string, unknown>,
) {
  prisma.project.findFirst.mockResolvedValue(row);
  prisma.projectMember.count.mockResolvedValue(1);
  prisma.milestone.groupBy.mockResolvedValue([]);
  prisma.task.groupBy.mockResolvedValue([]);
}

const CREATED_ROW = {
  id: 9n,
  teamId: 7n,
  name: '校园二手书平台',
  description: '',
  status: 'planning',
  approvalStatus: 'none',
  startDate: null,
  endDate: null,
  createdAt: new Date('2026-12-05T12:00:00Z'),
  deleted: 0,
};

describe('ProjectsService.listMembers（红线 9：项目成员列表须校验团队归属）', () => {
  it('项目不存在 → 404', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue(null);
    await expect(service.listMembers('1', '99')).rejects.toMatchObject({
      code: 404,
      message: '项目不存在',
    });
    expect(prisma.projectMember.findMany).not.toHaveBeenCalled();
  });

  it('非本项目所属课题组成员 → 403，不返回任何成员信息', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue({ id: 2n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue(null);
    await expect(service.listMembers('1', '2')).rejects.toMatchObject({
      code: 403,
      message: '不是该课题组的成员，无权访问',
    });
    // 越权请求不允许触达成员数据
    expect(prisma.projectMember.findMany).not.toHaveBeenCalled();
  });

  it('本课题组成员 → 返回成员列表', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue({ id: 2n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    prisma.projectMember.findMany.mockResolvedValue([
      {
        userId: 1n,
        createdAt: new Date('2026-11-11T12:00:00Z'),
        user: {
          username: 'zhangsan',
          nickname: '张三',
          avatar: '',
          email: 'z@example.com',
        },
      },
    ]);

    const result = await service.listMembers('1', '2');

    expect(result).toHaveLength(1);
    expect(result[0].username).toBe('zhangsan');
    // 读 mock.calls 显式断言，避免 expect.any 触发 no-unsafe-assignment
    const listCalls = prisma.projectMember.findMany.mock
      .calls as unknown as Array<
      [{ where: { projectId: bigint; deleted: number } }]
    >;
    expect(listCalls).toHaveLength(1);
    expect(listCalls[0][0].where).toEqual({ projectId: 2n, deleted: 0 });
  });
});

describe('ProjectsService.create 的立项审批接缝（卡 A-2）', () => {
  it('不勾审批：与历史行为一致，项目落库不带 pending，也不建审批单', async () => {
    const { service, prisma, tx, approvals } = createService();
    mockCallerIsMember(prisma);
    tx.project.create.mockResolvedValue(CREATED_ROW);
    mockProjectAggregates(prisma, CREATED_ROW);

    const item = await service.create('1', {
      name: '校园二手书平台',
      teamId: '7',
    });

    expect(item.approvalStatus).toBe('none');
    expect(approvals.createInTransaction).not.toHaveBeenCalled();
    const createCalls = tx.project.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(createCalls[0][0].data.approvalStatus).toBeUndefined();
  });

  it('勾审批：项目以 pending 落库，审批单在同事务里创建，条目带出 pending', async () => {
    const { service, prisma, tx, approvals } = createService();
    mockCallerIsMember(prisma);
    tx.project.create.mockResolvedValue({
      ...CREATED_ROW,
      approvalStatus: 'pending',
    });
    mockProjectAggregates(prisma, {
      ...CREATED_ROW,
      approvalStatus: 'pending',
    });

    const item = await service.create('1', {
      name: '校园二手书平台',
      teamId: '7',
      submitApproval: true,
      approverId: '2',
    });

    expect(item.approvalStatus).toBe('pending');
    const createCalls = tx.project.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(createCalls[0][0].data.approvalStatus).toBe('pending');
    expect(approvals.createInTransaction).toHaveBeenCalledTimes(1);
    const approvalCalls = approvals.createInTransaction.mock
      .calls as unknown as Array<[unknown, Record<string, unknown>]>;
    expect(approvalCalls[0][1]).toEqual({
      type: 'project_founding',
      refId: 9n,
      title: '校园二手书平台',
      teamId: 7n,
      applicantId: 1n,
      approverId: 2n,
    });
    // 审批单在 project.create 与 projectMember.create 之后、同一事务内
    expect(tx.projectMember.create).toHaveBeenCalled();
  });

  it('勾审批但没给审批人 → 400，项目不落库', async () => {
    const { service, prisma, tx, approvals } = createService();
    mockCallerIsMember(prisma);

    await expect(
      service.create('1', {
        name: '校园二手书平台',
        teamId: '7',
        submitApproval: true,
      }),
    ).rejects.toMatchObject({
      code: 400,
      message: '提交审批时必须指定审批人',
    });
    expect(tx.project.create).not.toHaveBeenCalled();
    expect(approvals.createInTransaction).not.toHaveBeenCalled();
  });

  it('审批人资格不合格（审批服务抛 400）→ 整体回滚，项目也不创建', async () => {
    const { service, prisma, tx, approvals } = createService();
    mockCallerIsMember(prisma);
    tx.project.create.mockResolvedValue({
      ...CREATED_ROW,
      approvalStatus: 'pending',
    });
    tx.projectMember.create.mockResolvedValue({});
    approvals.createInTransaction.mockRejectedValue({
      code: 400,
      message: '审批人需为该课题组的组长或管理员',
    });

    await expect(
      service.create('1', {
        name: '校园二手书平台',
        teamId: '7',
        submitApproval: true,
        approverId: '3',
      }),
    ).rejects.toMatchObject({
      code: 400,
      message: '审批人需为该课题组的组长或管理员',
    });
    // 同事务回滚：建项目的调用发生过，但事务整体失败，对外没有项目产生
    expect(tx.project.create).toHaveBeenCalledTimes(1);
    expect(prisma.project.count).not.toHaveBeenCalled();
  });
});

describe('ProjectsService.update 的待审批状态保护（Issue #121）', () => {
  /** 打通 requireProject（项目行 + 团队成员）与 toProjectItem 的聚合查询 */
  function mockUpdateContext(
    prisma: ReturnType<typeof createService>['prisma'],
    approvalStatus: string,
  ) {
    const row = { ...CREATED_ROW, id: 9n, approvalStatus };
    prisma.project.findFirst.mockResolvedValue(row);
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    prisma.project.update.mockResolvedValue({ ...row });
    prisma.projectMember.count.mockResolvedValue(1);
    prisma.milestone.groupBy.mockResolvedValue([]);
    prisma.task.groupBy.mockResolvedValue([]);
    return row;
  }

  it('pending 项目变更 status → 403「项目审批中，暂不能变更状态」，不写库', async () => {
    const { service, prisma } = createService();
    mockUpdateContext(prisma, 'pending');

    await expect(
      service.update('1', '9', { status: 'active' }),
    ).rejects.toMatchObject({
      code: 403,
      message: '项目审批中，暂不能变更状态',
    });
    expect(prisma.project.update).not.toHaveBeenCalled();
  });

  it('pending 项目仅编辑名称 / 简介 / 日期（不传 status）→ 正常更新', async () => {
    const { service, prisma } = createService();
    mockUpdateContext(prisma, 'pending');

    const item = await service.update('1', '9', {
      name: '新名称',
      description: '待审批补充说明',
      startDate: '2026-12-01',
      endDate: '2027-01-31',
    });

    expect(item.name).toBe('校园二手书平台');
    const updateCalls = prisma.project.update.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].data).toMatchObject({
      name: '新名称',
      description: '待审批补充说明',
    });
    expect(updateCalls[0][0].data).not.toHaveProperty('status');
  });

  it('pending 项目传相同 status 同时改名 → 放行并写入', async () => {
    const { service, prisma } = createService();
    mockUpdateContext(prisma, 'pending');

    await service.update('1', '9', { name: '改名', status: 'planning' });

    const updateCalls = prisma.project.update.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].data).toMatchObject({
      name: '改名',
      status: 'planning',
    });
  });

  it('none 存量项目变更 status → 正常更新且写入新状态', async () => {
    const { service, prisma } = createService();
    mockUpdateContext(prisma, 'none');

    await service.update('1', '9', { status: 'active' });

    const updateCalls = prisma.project.update.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].data.status).toBe('active');
  });

  it('approved 项目变更 status → 正常更新', async () => {
    const { service, prisma } = createService();
    mockUpdateContext(prisma, 'approved');

    await service.update('1', '9', { status: 'active' });

    const updateCalls = prisma.project.update.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].data.status).toBe('active');
  });

  it('rejected 项目变更 status → 正常更新', async () => {
    const { service, prisma } = createService();
    mockUpdateContext(prisma, 'rejected');

    await service.update('1', '9', { status: 'active' });

    const updateCalls = prisma.project.update.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].data.status).toBe('active');
  });
});

describe('ProjectsService.removeMember（Issue #119：最后一名成员不可移除）', () => {
  /** 打通 requireProject（项目行 + 团队成员）、目标成员行与软删写入 */
  function mockRemoveMemberContext(
    prisma: ReturnType<typeof createService>['prisma'],
  ) {
    prisma.project.findFirst.mockResolvedValue({ id: 9n, teamId: 7n });
    mockCallerIsMember(prisma);
    prisma.projectMember.findFirst.mockResolvedValue({ id: 11n });
    prisma.projectMember.update.mockResolvedValue({});
  }

  it('只剩 1 名有效成员时移除该成员 → 409「最后一名」，不软删', async () => {
    const { service, prisma } = createService();
    mockRemoveMemberContext(prisma);
    prisma.projectMember.count.mockResolvedValue(1);

    await expect(service.removeMember('1', '9', '2')).rejects.toMatchObject({
      code: 409,
      message: expect.stringContaining('最后一名') as unknown,
    });
    expect(prisma.projectMember.update).not.toHaveBeenCalled();
    const countCalls = prisma.projectMember.count.mock
      .calls as unknown as Array<
      [{ where: { projectId: bigint; deleted: number } }]
    >;
    expect(countCalls).toHaveLength(1);
    expect(countCalls[0][0].where).toEqual({ projectId: 9n, deleted: 0 });
  });

  it('有 2 名有效成员时移除其中 1 名 → 正常软删', async () => {
    const { service, prisma } = createService();
    mockRemoveMemberContext(prisma);
    prisma.projectMember.count.mockResolvedValue(2);

    await service.removeMember('1', '9', '2');

    const updateCalls = prisma.projectMember.update.mock
      .calls as unknown as Array<
      [{ where: { id: bigint }; data: { deleted: number } }]
    >;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0]).toEqual({
      where: { id: 11n },
      data: { deleted: 1 },
    });
  });

  it('目标成员不在项目中 → 404「该成员不在项目中」，不软删', async () => {
    const { service, prisma } = createService();
    mockRemoveMemberContext(prisma);
    prisma.projectMember.findFirst.mockResolvedValue(null);

    await expect(service.removeMember('1', '9', '2')).rejects.toMatchObject({
      code: 404,
      message: '该成员不在项目中',
    });
    expect(prisma.projectMember.update).not.toHaveBeenCalled();
  });
});

describe('ProjectsService.remove 的在途审批拦截（卡 A-2）', () => {
  it('待审批中的项目不能删 → 409，逻辑删除不执行', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue({
      id: 9n,
      teamId: 7n,
      approvalStatus: 'pending',
    });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });

    await expect(service.remove('1', '9')).rejects.toMatchObject({
      code: 409,
      message: '项目正在审批中，暂不能删除',
    });
    expect(prisma.project.update).not.toHaveBeenCalled();
  });

  it('未提交审批（none）的项目照常删除', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue({
      id: 9n,
      teamId: 7n,
      approvalStatus: 'none',
    });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    prisma.project.update.mockResolvedValue({});

    await service.remove('1', '9');

    const updateCalls = prisma.project.update.mock.calls as unknown as Array<
      [{ where: { id: bigint }; data: { deleted: number } }]
    >;
    expect(updateCalls[0][0].where.id).toBe(9n);
    expect(updateCalls[0][0].data.deleted).toBe(1);
  });
});

describe('ProjectsService.list 的 teamId 限定（docs/01 项目列表口径）', () => {
  /** 打通列表主查询：count 与 findMany 的入参原样回传，便于断言 where */
  function mockListQuery(prisma: ReturnType<typeof createService>['prisma']) {
    prisma.project.count.mockResolvedValue(1);
    prisma.project.findMany.mockResolvedValue([CREATED_ROW]);
    // toProjectItem 的聚合查询
    prisma.project.findFirst.mockResolvedValue(CREATED_ROW);
    prisma.projectMember.count.mockResolvedValue(1);
    prisma.milestone.groupBy.mockResolvedValue([]);
    prisma.task.groupBy.mockResolvedValue([]);
  }

  it('teamId 是本人所在组：where 限定到该组并正常返回', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { teamId: 7n },
      { teamId: 9n },
    ]);
    mockListQuery(prisma);

    const result = await service.list('1', { teamId: '7' });

    expect(result.total).toBe(1);
    expect(result.list[0].teamId).toBe('7');
    const where = (
      prisma.project.count.mock.calls[0][0] as { where: { teamId: unknown } }
    ).where;
    expect(where.teamId).toBe(7n);
  });

  it.each(['8', 'abc'])(
    'teamId=%s 不是本人所在组或非法：空页且不查项目表',
    async (teamId) => {
      const { service, prisma } = createService();
      prisma.teamMember.findMany.mockResolvedValue([
        { teamId: 7n },
        { teamId: 9n },
      ]);

      const result = await service.list('1', { teamId, page: 2, size: 5 });

      expect(result).toEqual({ list: [], total: 0, page: 2, size: 5 });
      expect(prisma.project.count).not.toHaveBeenCalled();
      expect(prisma.project.findMany).not.toHaveBeenCalled();
    },
  );

  it('不传 teamId 时保持原口径：全部所在组 in 过滤', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { teamId: 7n },
      { teamId: 9n },
    ]);
    mockListQuery(prisma);

    await service.list('1', {});

    const where = (
      prisma.project.count.mock.calls[0][0] as { where: { teamId: unknown } }
    ).where;
    expect(where.teamId).toEqual({ in: [7n, 9n] });
  });
});
