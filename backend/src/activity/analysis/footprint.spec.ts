import { Prisma } from '@prisma/client';
import {
  bucketByDay,
  DIMENSIONS,
  evaluateActivities,
  LOG_LIMIT,
  MODEL_VERSION,
  type ActivityRow,
} from './participation';
import { StatsService } from './stats.service';
import { PrismaService } from '../../prisma/prisma.service';

/** 造一行 activity_log（id 同时充当 refId，refType 按类型给出；teamId 供足迹按组分桶） */
function row(
  id: number,
  type = 'task_create',
  refType = 'task',
  teamId = 8n,
  time = '2026-11-10T02:00:00Z',
): ActivityRow & { teamId: bigint } {
  return {
    id: BigInt(id),
    userId: 1n,
    teamId,
    type,
    refType,
    refId: BigInt(id),
    weight: '999',
    createdAt: new Date(time),
  };
}

describe('按北京时间自然日分桶（docs/03 第十一节）', () => {
  it('只统计有效行为，逐日合并各维度并升序返回', () => {
    const rows = [
      row(1, 'task_create', 'task', 8n, '2026-11-09T15:59:59Z'),
      // 16:00 UTC 是北京次日的零点，应归到 11-10 而不是 11-09
      row(2, 'task_done', 'task', 8n, '2026-11-09T16:00:00Z'),
      row(3, 'comment_create', 'message', 8n, '2026-11-10T02:00:00Z'),
      // 与第 1 行同日同维度的另一条行为
      row(4, 'task_create', 'task', 8n, '2026-11-10T01:00:00Z'),
    ];
    const details = evaluateActivities(rows, new Set(['2']), new Set(['3/1']));
    const days = bucketByDay(details);
    expect(days).toEqual([
      {
        date: '2026-11-09',
        counts: {
          task: 1,
          achievement: 0,
          milestone: 0,
          meeting: 0,
          literature: 0,
          discussion: 0,
        },
        total: 1,
      },
      {
        date: '2026-11-10',
        counts: {
          task: 2,
          achievement: 0,
          milestone: 0,
          meeting: 0,
          literature: 0,
          discussion: 1,
        },
        total: 3,
      },
    ]);
  });

  it('counts 固定输出六个维度键，键序同 DIMENSIONS', () => {
    const [day] = bucketByDay(
      evaluateActivities([row(1)], new Set(), new Set()),
    );
    expect(Object.keys(day.counts)).toEqual(DIMENSIONS.map((d) => d.key));
    expect(day.total).toBe(1);
  });

  it('无效行为不落桶，无行为日期不出现', () => {
    const details = evaluateActivities(
      [
        row(1, 'login', ''),
        { ...row(2), weight: '0.00' },
        row(3, 'task_create', 'task', 8n, '2026-12-01T00:00:00Z'),
      ],
      new Set(),
      new Set(),
    );
    const days = bucketByDay(details);
    expect(days.map((d) => d.date)).toEqual(['2026-12-01']);
    expect(days[0].total).toBe(1);
  });

  it('空输入返回空数组', () => {
    expect(bucketByDay([])).toEqual([]);
  });
});

/** StatsService.footprint 的替身数据库：足迹只触达这五张表 */
function createService() {
  const tx = {
    teamMember: { findMany: jest.fn() },
    activityLog: { findMany: jest.fn() },
    task: { findMany: jest.fn() },
    message: { findMany: jest.fn() },
    achievement: { findMany: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
    ),
  };
  const service = new StatsService(prisma as unknown as PrismaService);
  return { service, tx, prisma };
}

describe('StatsService.footprint（docs/01 §七「个人协作足迹」）', () => {
  // 固定「今天」：北京时间 2026-12-18 18:00，避免用例随真实日期漂移
  beforeEach(() =>
    jest.useFakeTimers().setSystemTime(new Date('2026-12-18T10:00:00Z')),
  );
  afterEach(() => jest.useRealTimers());

  function mockDefault() {
    const ctx = createService();
    ctx.tx.teamMember.findMany.mockResolvedValue([
      { teamId: 8n },
      { teamId: 9n },
    ]);
    ctx.tx.activityLog.findMany.mockResolvedValue([]);
    return ctx;
  }

  it('窗口与读取上限：近 days 天、北京时间零点起，take = LOG_LIMIT + 1，事务只读 RepeatableRead', async () => {
    const { service, tx, prisma } = mockDefault();

    const result = (await service.footprint('1', 371)) as Record<
      string,
      unknown
    >;

    // to 是北京时间今天，from 是往前数 days-1 天：2026-12-18 - 370 = 2025-12-13
    expect(result).toMatchObject({
      modelVersion: MODEL_VERSION,
      days: 371,
      from: '2025-12-13',
      to: '2026-12-18',
    });
    expect(tx.activityLog.findMany).toHaveBeenCalledWith({
      where: {
        teamId: { in: [8n, 9n] },
        userId: 1n,
        createdAt: { gte: new Date('2025-12-12T16:00:00.000Z') },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: LOG_LIMIT + 1,
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  });

  it('同一 type/refId 在两个课题组各计一次（去重键含课题组）', async () => {
    const { service, tx } = mockDefault();
    tx.activityLog.findMany.mockResolvedValue([
      row(1, 'task_done', 'task', 8n),
      row(2, 'task_done', 'task', 9n),
      // 组内重复的同对象只计最早一条
      { ...row(3, 'task_done', 'task', 8n), refId: 1n },
    ]);
    tx.task.findMany.mockImplementation(
      (args: { where: { project: { teamId: bigint } } }) => {
        // 各组只认本组项目下的已完成任务
        const teamId = args.where.project.teamId;
        return Promise.resolve(teamId === 8n ? [{ id: 1n }] : [{ id: 2n }]);
      },
    );

    const result = (await service.footprint('1', 30)) as {
      total: number;
      list: { counts: Record<string, number>; total: number }[];
      totals: Record<string, number>;
    };

    // 每组分别校验已完成任务，且 where 里带各自的 teamId
    expect(tx.task.findMany).toHaveBeenCalledTimes(2);
    // 第二次调用是课题组 9：只认本组项目下的已完成任务
    expect(tx.task.findMany).toHaveBeenNthCalledWith(2, {
      where: {
        id: { in: [2n] },
        deleted: 0,
        status: 'done',
        project: { teamId: 9n, deleted: 0 },
      },
      select: { id: true },
    });
    expect(result.total).toBe(2);
    expect(result.list[0].counts.task).toBe(2);
    expect(result.totals.task).toBe(2);
  });

  it('撤销行（weight=0）不占用去重键也不计入', async () => {
    const { service, tx } = mockDefault();
    tx.teamMember.findMany.mockResolvedValue([{ teamId: 8n }]);
    tx.activityLog.findMany.mockResolvedValue([
      { ...row(1), weight: '0.00' },
      row(2),
    ]);

    const result = (await service.footprint('1', 7)) as { total: number };

    expect(result.total).toBe(1);
    expect(tx.task.findMany).not.toHaveBeenCalled();
    expect(tx.message.findMany).not.toHaveBeenCalled();
    expect(tx.achievement.findMany).not.toHaveBeenCalled();
  });

  it('list 只含有有效行为的日期（稀疏），仍按日期升序', async () => {
    const { service, tx } = mockDefault();
    tx.teamMember.findMany.mockResolvedValue([{ teamId: 8n }]);
    tx.activityLog.findMany.mockResolvedValue([
      row(1, 'task_create', 'task', 8n, '2026-12-01T02:00:00Z'),
      row(2, 'literature_upload', 'literature', 8n, '2026-12-15T02:00:00Z'),
      row(3, 'literature_upload', 'literature', 8n, '2026-12-15T03:00:00Z'),
    ]);

    const result = (await service.footprint('1', 371)) as {
      list: { date: string; total: number }[];
      total: number;
      totals: Record<string, number>;
    };

    expect(result.list.map((day) => day.date)).toEqual([
      '2026-12-01',
      '2026-12-15',
    ]);
    expect(result.list[1].total).toBe(2);
    expect(result.total).toBe(3);
    // 中间的空档日期不计入 totals
    expect(result.totals).toEqual({
      task: 1,
      achievement: 0,
      milestone: 0,
      meeting: 0,
      literature: 2,
      discussion: 0,
    });
  });

  it('没有有效行为时 list 为空、total 为 0、六个维度全为 0', async () => {
    const { service, tx } = mockDefault();
    tx.teamMember.findMany.mockResolvedValue([]);

    const result = (await service.footprint('1', 7)) as {
      total: number;
      list: unknown[];
      totals: Record<string, number>;
    };

    expect(result.total).toBe(0);
    expect(result.list).toEqual([]);
    expect(Object.values(result.totals)).toEqual([0, 0, 0, 0, 0, 0]);
    // 没有任何在组时根本不查流水
    expect(tx.activityLog.findMany).not.toHaveBeenCalled();
  });

  it('超出首版读取上限明确 400，不截断统计', async () => {
    const { service, tx } = mockDefault();
    tx.activityLog.findMany.mockResolvedValue(
      Array.from({ length: LOG_LIMIT + 1 }, () => row(1)),
    );

    await expect(service.footprint('1', 371)).rejects.toMatchObject({
      code: 400,
      message: '个人流水超过首版统计上限，请联系维护者',
    });
  });
});
