import { TasksService } from './tasks.service';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityService } from '../activity/activity.service';

function createService() {
  const tx = {
    task: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      create: jest.fn<Promise<unknown>, [unknown]>(),
      update: jest.fn<Promise<unknown>, [unknown]>(),
    },
    taskAssignee: {
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
      create: jest.fn<Promise<unknown>, [unknown]>(),
      update: jest.fn<Promise<unknown>, [unknown]>(),
    },
  };
  const prisma = {
    project: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
    },
    teamMember: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    task: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
      count: jest.fn<Promise<number>, [unknown]>(),
      update: jest.fn<Promise<unknown>, [unknown]>(),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const activity = {
    recordInTransaction: jest.fn<Promise<void>, [unknown, unknown]>(),
    recordOnce: jest.fn<Promise<boolean>, [unknown, unknown]>(),
    record: jest.fn<Promise<void>, [unknown]>(),
  };
  const service = new TasksService(
    prisma as unknown as PrismaService,
    activity as unknown as ActivityService,
  );
  tx.taskAssignee.findMany.mockResolvedValue([]);
  return { service, prisma, tx, activity };
}

const PROJECT = { id: 3n, teamId: 7n };
const CREATED_TASK = {
  id: 11n,
  projectId: 3n,
  title: '冒烟任务',
  description: '',
  status: 'todo',
  priority: 'medium',
  dueDate: null,
  sortOrder: 100,
  createdAt: new Date('2026-11-11T12:00:00Z'),
  updatedAt: new Date('2026-11-11T12:00:00Z'),
  project: { name: '项目甲', teamId: 7n },
  assignees: [],
};

/** 打通 requireProject（操作者 user 1 是组 7 成员） */
function mockCallerIsMember(
  prisma: ReturnType<typeof createService>['prisma'],
  approvalStatus = 'none',
) {
  prisma.project.findFirst.mockResolvedValue({
    ...PROJECT,
    approvalStatus,
  });
  prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
}

describe('TasksService.create 的负责人校验', () => {
  it('负责人不是本课题组成员 → 400', async () => {
    const { service, prisma, tx } = createService();
    mockCallerIsMember(prisma);
    // resolveAssignees 内批量查找成员（无）
    prisma.project.findFirst.mockResolvedValue(PROJECT);
    prisma.teamMember.findMany
      .mockResolvedValueOnce([{ teamId: 7n }])
      .mockResolvedValueOnce([]);

    await expect(
      service.create('1', {
        projectId: '3',
        title: '冒烟任务',
        assigneeIds: ['99'],
      }),
    ).rejects.toMatchObject({
      code: 400,
      message: '负责人必须是本课题组成员',
    });
    expect(tx.task.create).not.toHaveBeenCalled();
  });

  it('负责人是本课题组成员 → 正常建任务并写埋点', async () => {
    const { service, prisma, tx, activity } = createService();
    mockCallerIsMember(prisma);
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 2n,
      role: 'member',
    });
    tx.task.findFirst.mockResolvedValue(null); // 列内无任务 → sortOrder=100
    prisma.teamMember.findMany
      .mockResolvedValueOnce([{ teamId: 7n }])
      .mockResolvedValueOnce([{ userId: 2n }]);
    tx.taskAssignee.findMany.mockResolvedValue([]);
    tx.task.create.mockResolvedValue(CREATED_TASK);
    // create 收尾走 detail：requireTask 回查
    prisma.task.findFirst.mockResolvedValue({
      ...CREATED_TASK,
      assignees: [
        { userId: 2n, user: { id: 2n, username: 'lisi', nickname: '李四' } },
      ],
    });

    const result = await service.create('1', {
      projectId: '3',
      title: '冒烟任务',
      assigneeIds: ['2'],
    });

    expect(result.assignees).toEqual([{ userId: '2', nickname: '李四' }]);
    expect(tx.taskAssignee.create).toHaveBeenCalledWith({
      data: { taskId: 11n, userId: 2n },
    });
    expect(activity.recordInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ type: 'task_create', refId: 11n }),
    );
  });

  it('不传负责人 → 待认领，不做组员校验', async () => {
    const { service, prisma, tx } = createService();
    mockCallerIsMember(prisma);
    tx.task.findFirst.mockResolvedValue(null);
    tx.task.create.mockResolvedValue(CREATED_TASK);
    prisma.task.findFirst.mockResolvedValue(CREATED_TASK);

    await service.create('1', { projectId: '3', title: '冒烟任务' });

    expect(prisma.teamMember.findFirst).not.toHaveBeenCalled();
    // 读 mock.calls 显式断言，避免 expect.any 触发 no-unsafe-assignment
    const createCalls = tx.task.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0][0].data).not.toHaveProperty('assigneeId');
    expect(tx.taskAssignee.create).not.toHaveBeenCalled();
  });

  it('去重负责人，并在更新时软删移除项、恢复原关系行', async () => {
    const { service, prisma, tx } = createService();
    mockCallerIsMember(prisma);
    prisma.project.findFirst.mockResolvedValue(PROJECT);
    prisma.teamMember.findMany.mockImplementation((args: unknown) => {
      const query = args as { where?: { userId?: { in?: bigint[] } } };
      return Promise.resolve(
        query.where?.userId?.in
          ? [{ userId: 2n }, { userId: 3n }]
          : [{ teamId: 7n }],
      );
    });
    tx.task.findFirst.mockResolvedValue(null);
    tx.task.create.mockResolvedValue(CREATED_TASK);
    tx.taskAssignee.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: 21n, userId: 2n, deleted: 0 },
        { id: 22n, userId: 3n, deleted: 0 },
      ])
      .mockResolvedValueOnce([
        { id: 21n, userId: 2n, deleted: 1 },
        { id: 22n, userId: 3n, deleted: 0 },
      ]);
    prisma.task.findFirst.mockResolvedValue({ ...CREATED_TASK, assignees: [] });

    const created = await service.create('1', {
      projectId: '3',
      title: '双负责人',
      assigneeIds: ['2', '2', '3'],
    });
    expect(tx.taskAssignee.create).toHaveBeenCalledTimes(2);
    expect(created.assignees).toEqual([]);

    await service.update('1', created.id, { assigneeIds: ['3'] });
    expect(tx.taskAssignee.update).toHaveBeenCalledWith({
      where: { id: 21n },
      data: { deleted: 1 },
    });
    await service.update('1', created.id, { assigneeIds: ['3', '2'] });
    expect(tx.taskAssignee.update).toHaveBeenCalledWith({
      where: { id: 21n },
      data: { deleted: 0 },
    });
    expect(tx.taskAssignee.create).toHaveBeenCalledTimes(2);
  });
});

describe('TasksService.create 的立项审批拦截（卡 A-2）', () => {
  it('项目待审批（pending）→ 403，任务不落库', async () => {
    const { service, prisma, tx } = createService();
    mockCallerIsMember(prisma, 'pending');

    await expect(
      service.create('1', { projectId: '3', title: '冒烟任务' }),
    ).rejects.toMatchObject({
      code: 403,
      message: '项目正在审批中，审批通过后才能新建任务',
    });
    expect(tx.task.create).not.toHaveBeenCalled();
  });

  it('项目已驳回（rejected）→ 403，提示先重提审批', async () => {
    const { service, prisma, tx } = createService();
    mockCallerIsMember(prisma, 'rejected');

    await expect(
      service.create('1', { projectId: '3', title: '冒烟任务' }),
    ).rejects.toMatchObject({
      code: 403,
      message: '项目审批未通过，暂不能新建任务；可查看驳回理由并修改后重提审批',
    });
    expect(tx.task.create).not.toHaveBeenCalled();
  });

  it('从未提交审批（none，存量项目）→ 不受影响照常创建', async () => {
    const { service, prisma, tx } = createService();
    mockCallerIsMember(prisma, 'none');
    tx.task.findFirst.mockResolvedValue(null);
    tx.task.create.mockResolvedValue(CREATED_TASK);
    prisma.task.findFirst.mockResolvedValue(CREATED_TASK);

    const result = await service.create('1', {
      projectId: '3',
      title: '冒烟任务',
    });

    expect(result.title).toBe('冒烟任务');
  });
});
