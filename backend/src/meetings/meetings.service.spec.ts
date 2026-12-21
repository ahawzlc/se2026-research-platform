import { MeetingsService } from './meetings.service';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityService } from '../activity/activity.service';

/** 会议行快照（带 include 关系） */
interface MeetingRow {
  id: bigint;
  projectId: bigint;
  title: string;
  heldAt: Date | null;
  endedAt: Date | null;
  creatorId: bigint | null;
  location: string | null;
  content: string | null;
  createdAt: Date;
  updatedAt: Date;
  deleted: number;
  project: { name: string; teamId: bigint };
  attendees: Array<{
    userId: bigint;
    user: {
      username: string;
      nickname: string;
      avatar: string;
      email: string;
    };
  }>;
}

/** 参会人行快照 */
interface AttendeeRow {
  id: bigint;
  meetingId: bigint;
  userId: bigint;
  deleted: number;
}

function buildMeeting(overrides: Partial<MeetingRow> = {}): MeetingRow {
  return {
    id: 5n,
    projectId: 3n,
    title: '周会',
    heldAt: new Date('2026-11-10T06:30:00Z'), // 北京时间 14:30
    endedAt: null,
    creatorId: 1n,
    location: '线上',
    content: '讨论进度',
    createdAt: new Date('2026-11-05T02:00:00Z'),
    updatedAt: new Date('2026-11-05T02:00:00Z'),
    deleted: 0,
    project: { name: '智能感知实验平台', teamId: 7n },
    attendees: [],
    ...overrides,
  };
}

/** 明确类型的 jest.fn 集合，避免 mockResolvedValue 传入 any */
function createService() {
  const tx = {
    meeting: {
      create: jest.fn<Promise<MeetingRow>, [unknown]>(),
      update: jest.fn<Promise<MeetingRow>, [unknown]>(),
    },
    meetingAttendee: {
      createMany: jest.fn<Promise<{ count: number }>, [unknown]>(),
      create: jest.fn<Promise<AttendeeRow>, [unknown]>(),
      findMany: jest.fn<Promise<AttendeeRow[]>, [unknown]>(),
      update: jest.fn<Promise<AttendeeRow>, [unknown]>(),
    },
    activityLog: {
      count: jest.fn<Promise<number>, [unknown]>(),
    },
  };
  const prisma = {
    meeting: {
      create: jest.fn<Promise<MeetingRow>, [unknown]>(),
      findFirst: jest.fn<Promise<MeetingRow | null>, [unknown]>(),
      findMany: jest.fn<Promise<MeetingRow[]>, [unknown]>(),
      count: jest.fn<Promise<number>, [unknown]>(),
      update: jest.fn<Promise<MeetingRow>, [unknown]>(),
      updateMany: jest.fn<Promise<{ count: number }>, [unknown]>(),
    },
    meetingAttendee: {
      createMany: jest.fn<Promise<{ count: number }>, [unknown]>(),
      create: jest.fn<Promise<AttendeeRow>, [unknown]>(),
      findMany: jest.fn<Promise<AttendeeRow[]>, [unknown]>(),
      update: jest.fn<Promise<AttendeeRow>, [unknown]>(),
    },
    project: {
      findFirst: jest.fn<
        Promise<{ id: bigint; teamId: bigint } | null>,
        [unknown]
      >(),
    },
    teamMember: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<
        Promise<Array<{ userId: bigint; teamId?: bigint; role?: string }>>,
        [unknown]
      >(),
    },
    // 未读角标聚合（Issue #71 M-2）需要查讨论区会话与消息
    conversation: {
      findMany: jest.fn<Promise<unknown[]>, [unknown]>().mockResolvedValue([]),
    },
    message: {
      findMany: jest.fn<Promise<unknown[]>, [unknown]>().mockResolvedValue([]),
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
  const service = new MeetingsService(
    prisma as unknown as PrismaService,
    activity as unknown as ActivityService,
  );
  return { service, prisma, tx, activity };
}

async function expectBizError(
  promise: Promise<unknown>,
  code: number,
  message: string,
) {
  await expect(promise).rejects.toMatchObject({ code, message });
}

describe('MeetingsService.create', () => {
  it('项目不存在 → 404', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue(null);
    await expectBizError(
      service.create('1', { projectId: '99', title: '周会' }),
      404,
      '项目不存在',
    );
  });

  it('参会人不是本组成员 → 400', async () => {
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
        title: '周会',
        attendeeIds: ['1', '2'],
      }),
      400,
      '参会人必须是本课题组成员',
    );
  });

  it('创建成功：写 meeting + 参会人 + 创建者 meeting_create + 每人 meeting_attend', async () => {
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
    tx.meeting.create.mockResolvedValue(buildMeeting());
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting());

    const result = await service.create('1', {
      projectId: '3',
      title: '周会',
      heldAt: '2026-11-10 14:30:00',
      location: '线上',
      content: '讨论进度',
      attendeeIds: ['1', '2'],
    });

    expect(result.id).toBe('5');
    expect(result.heldAt).toBe('2026-11-10 14:30:00');
    expect(tx.meeting.create).toHaveBeenCalledWith({
      data: {
        projectId: 3n,
        title: '周会',
        heldAt: new Date('2026-11-10T06:30:00Z'),
        creatorId: 1n,
        location: '线上',
        content: '讨论进度',
      },
    });
    expect(tx.meetingAttendee.createMany).toHaveBeenCalledWith({
      data: [
        { meetingId: 5n, userId: 1n },
        { meetingId: 5n, userId: 2n },
      ],
    });
    expect(activity.recordInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        userId: '1',
        type: 'meeting_create',
        refType: 'meeting',
        refId: 5n,
      }),
    );
    expect(activity.recordOnce).toHaveBeenCalledTimes(2);
    expect(activity.recordOnce).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ userId: 1n, type: 'meeting_attend' }),
    );
    expect(activity.recordOnce).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ userId: 2n, type: 'meeting_attend' }),
    );
  });

  it('参会人最多 50 人', async () => {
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
        title: '周会',
        attendeeIds: Array.from({ length: 51 }, (_, i) => String(i + 1)),
      }),
      400,
      '参会人最多 50 人',
    );
  });

  it('未填 heldAt 时存 null', async () => {
    const { service, prisma, tx } = createService();
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    tx.meeting.create.mockResolvedValue(buildMeeting({ heldAt: null }));
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting({ heldAt: null }));

    await service.create('1', { projectId: '3', title: '待定会议' });

    const createCalls = tx.meeting.create.mock.calls as unknown as Array<
      [{ data: { heldAt: Date | null } }]
    >;
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0][0].data.heldAt).toBeNull();
  });

  it('创建时把操作者写为 creatorId', async () => {
    const { service, prisma, tx } = createService();
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 2n,
      role: 'member',
    });
    tx.meeting.create.mockResolvedValue(buildMeeting({ creatorId: 2n }));
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting({ creatorId: 2n }));

    await service.create('2', { projectId: '3', title: '成员发起会议' });

    const createCall = tx.meeting.create.mock.calls[0][0] as {
      data: { creatorId: bigint };
    };
    expect(createCall.data.creatorId).toBe(2n);
  });
});

describe('MeetingsService.update', () => {
  it('创建人可编辑；普通组员不能编辑其他人的会议', async () => {
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting({ creatorId: 2n }));
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });

    await expectBizError(
      service.update('1', '5', { title: '被拒绝' }),
      403,
      '仅会议创建人或课题组组长/管理员可操作',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('课题组管理员可编辑他人创建的会议', async () => {
    const { service, prisma, tx } = createService();
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting({ creatorId: 2n }));
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'admin',
    });
    tx.meeting.update.mockResolvedValue(
      buildMeeting({ title: '管理员已编辑' }),
    );
    prisma.meeting.findFirst
      .mockResolvedValueOnce(buildMeeting({ creatorId: 2n }))
      .mockResolvedValueOnce(buildMeeting({ title: '管理员已编辑' }));

    await service.update('1', '5', { title: '管理员已编辑' });

    expect(tx.meeting.update).toHaveBeenCalledWith({
      where: { id: 5n },
      data: { title: '管理员已编辑' },
    });
  });

  it('参会人全量替换：移除的软删 + 撤销埋点，新增的写行 + 写埋点', async () => {
    const { service, prisma, tx, activity } = createService();
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting());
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
    tx.meetingAttendee.findMany.mockResolvedValue([
      { id: 100n, meetingId: 5n, userId: 1n, deleted: 0 },
      { id: 101n, meetingId: 5n, userId: 3n, deleted: 0 },
    ]);
    tx.meeting.update.mockResolvedValue(buildMeeting());

    await service.update('1', '5', { attendeeIds: ['1', '2'] });

    expect(tx.meetingAttendee.update).toHaveBeenCalledWith({
      where: { id: 101n },
      data: { deleted: 1 },
    });
    expect(activity.revoke).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ userId: '3', type: 'meeting_attend' }),
    );
    expect(tx.meetingAttendee.create).toHaveBeenCalledWith({
      data: { meetingId: 5n, userId: 2n },
    });
    expect(activity.recordOnce).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ userId: '2', type: 'meeting_attend' }),
    );
  });

  it('恢复软删的参会人：update deleted=0 而不是 create', async () => {
    const { service, prisma, tx } = createService();
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting());
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    prisma.teamMember.findMany.mockResolvedValue([{ userId: 2n }]);
    tx.meetingAttendee.findMany.mockResolvedValue([
      { id: 102n, meetingId: 5n, userId: 2n, deleted: 1 },
    ]);
    tx.meeting.update.mockResolvedValue(buildMeeting());

    await service.update('1', '5', { attendeeIds: ['2'] });

    expect(tx.meetingAttendee.update).toHaveBeenCalledWith({
      where: { id: 102n },
      data: { deleted: 0 },
    });
    expect(tx.meetingAttendee.create).not.toHaveBeenCalled();
  });

  it('清空参会人：传空数组全部软删 + 撤销埋点', async () => {
    const { service, prisma, tx, activity } = createService();
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting());
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    tx.meetingAttendee.findMany.mockResolvedValue([
      { id: 100n, meetingId: 5n, userId: 1n, deleted: 0 },
      { id: 101n, meetingId: 5n, userId: 2n, deleted: 0 },
    ]);
    tx.meeting.update.mockResolvedValue(buildMeeting());

    await service.update('1', '5', { attendeeIds: [] });

    expect(tx.meetingAttendee.update).toHaveBeenCalledTimes(2);
    expect(activity.revoke).toHaveBeenCalledTimes(2);
  });
});

describe('MeetingsService.remove', () => {
  it('逻辑删除会议，不撤销埋点', async () => {
    const { service, prisma, activity } = createService();
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting());
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'owner',
    });
    prisma.meeting.update.mockResolvedValue(buildMeeting({ deleted: 1 }));

    await service.remove('1', '5');

    expect(prisma.meeting.update).toHaveBeenCalledWith({
      where: { id: 5n },
      data: { deleted: 1 },
    });
    expect(activity.revoke).not.toHaveBeenCalled();
  });

  it('普通组员不能删除其他人的会议', async () => {
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting({ creatorId: 2n }));
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });

    await expectBizError(
      service.remove('1', '5'),
      403,
      '仅会议创建人或课题组组长/管理员可操作',
    );
    expect(prisma.meeting.update).not.toHaveBeenCalled();
  });
});

describe('MeetingsService.end', () => {
  it('有权限的用户提前结束未开始会议并立即返回 ended', async () => {
    const now = new Date('2026-11-24T00:00:00.000Z');
    jest.useFakeTimers().setSystemTime(now);
    const { service, prisma } = createService();
    prisma.meeting.findFirst
      .mockResolvedValueOnce(
        buildMeeting({
          heldAt: new Date(now.getTime() + 60 * 60_000),
          creatorId: 2n,
        }),
      )
      .mockResolvedValueOnce(
        buildMeeting({
          heldAt: new Date(now.getTime() + 60 * 60_000),
          endedAt: now,
          creatorId: 2n,
        }),
      )
      .mockResolvedValueOnce(
        buildMeeting({
          heldAt: new Date(now.getTime() + 60 * 60_000),
          endedAt: now,
          creatorId: 2n,
        }),
      );
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'admin',
    });
    prisma.meeting.updateMany.mockResolvedValue({ count: 1 });

    try {
      const result = await service.end('1', '5');
      expect(result.status).toBe('ended');
      expect(result.endedAt).toBe('2026-11-24 08:00:00');
      expect(prisma.meeting.updateMany).toHaveBeenCalledWith({
        where: { id: 5n, deleted: 0, endedAt: null },
        data: { endedAt: now },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('写入的 endedAt 截断到整秒：DATETIME(0) 会把亚秒进位，落库值不得晚于写入时刻（#115）', async () => {
    const now = new Date('2026-11-24T00:00:00.700Z'); // 亚秒 700ms
    jest.useFakeTimers().setSystemTime(now);
    const { service, prisma } = createService();
    const heldAt = new Date(now.getTime() + 60 * 60_000);
    const stored = new Date(Math.floor(now.getTime() / 1000) * 1000);
    prisma.meeting.findFirst
      .mockResolvedValueOnce(buildMeeting({ heldAt, creatorId: 2n }))
      .mockResolvedValue(
        buildMeeting({ heldAt, endedAt: stored, creatorId: 2n }),
      );
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'admin',
    });
    prisma.meeting.updateMany.mockResolvedValue({ count: 1 });

    try {
      await service.end('1', '5');
      const written = (
        prisma.meeting.updateMany.mock.calls[0][0] as {
          data: { endedAt: Date };
        }
      ).data.endedAt;
      expect(written.getTime() % 1000).toBe(0);
      expect(written.getTime()).toBeLessThanOrEqual(now.getTime());
    } finally {
      jest.useRealTimers();
    }
  });

  it('普通组员不能结束其他人的会议', async () => {
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting({ creatorId: 2n }));
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });

    await expectBizError(
      service.end('1', '5'),
      403,
      '仅会议创建人或课题组组长/管理员可操作',
    );
    expect(prisma.meeting.updateMany).not.toHaveBeenCalled();
  });

  it('重复结束幂等；自然结束的会议返回 409', async () => {
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue(
      buildMeeting({ endedAt: new Date() }),
    );
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });
    await service.end('1', '5');
    expect(prisma.meeting.updateMany).not.toHaveBeenCalled();

    const naturallyEnded = createService();
    naturallyEnded.prisma.meeting.findFirst.mockResolvedValue(
      buildMeeting({ heldAt: new Date(Date.now() - 3 * 60 * 60_000) }),
    );
    naturallyEnded.prisma.project.findFirst.mockResolvedValue({
      id: 3n,
      teamId: 7n,
    });
    naturallyEnded.prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });
    await expectBizError(
      naturallyEnded.service.end('1', '5'),
      409,
      '会议已结束',
    );
  });

  it('已结束时间优先于 heldAt 时间窗口', async () => {
    const now = new Date();
    jest.useFakeTimers().setSystemTime(now);
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue(
      buildMeeting({
        heldAt: new Date(now.getTime() + 60 * 60_000),
        endedAt: new Date(now.getTime() - 1),
      }),
    );
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });

    try {
      await expect(service.detail('1', '5')).resolves.toMatchObject({
        status: 'ended',
      });
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('MeetingsService.list', () => {
  it('无课题组返回空列表', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([]);
    const result = await service.list('1', { page: 1, size: 10 });
    expect(result).toEqual({ list: [], total: 0, page: 1, size: 10 });
  });
});

describe('MeetingsService.status（由时间推导，不入库）', () => {
  const now = new Date('2026-11-23T16:00:00.000Z'); // 北京时间次日 00:00

  beforeEach(() => jest.useFakeTimers().setSystemTime(now));
  afterEach(() => jest.useRealTimers());

  it.each([
    ['未安排时间', null, 'unscheduled', ''],
    [
      '开始前 1 毫秒',
      new Date(now.getTime() + 1),
      'upcoming',
      '2026-11-24 00:00:00',
    ],
    ['恰好开始', now, 'ongoing', '2026-11-24 00:00:00'],
    [
      '开始后 1 毫秒',
      new Date(now.getTime() - 1),
      'ongoing',
      '2026-11-23 23:59:59',
    ],
    [
      '开始后 119 分钟',
      new Date(now.getTime() - 119 * 60_000),
      'ongoing',
      '2026-11-23 22:01:00',
    ],
    [
      '默认时长结束前 1 毫秒',
      new Date(now.getTime() - 120 * 60_000 + 1),
      'ongoing',
      '2026-11-23 22:00:00',
    ],
    [
      '恰好开始后 120 分钟',
      new Date(now.getTime() - 120 * 60_000),
      'ended',
      '2026-11-23 22:00:00',
    ],
    [
      '开始后 121 分钟',
      new Date(now.getTime() - 121 * 60_000),
      'ended',
      '2026-11-23 21:59:00',
    ],
    [
      '超过 48 小时仍是未来会议',
      new Date(now.getTime() + 72 * 3_600_000),
      'upcoming',
      '2026-11-27 00:00:00',
    ],
  ] as const)('%s', async (_label, heldAt, status, formatted) => {
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue(buildMeeting({ heldAt }));
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });

    const result = await service.detail('1', '5');

    expect(result.status).toBe(status);
    expect(result.heldAt).toBe(formatted);
  });

  it('列表也返回状态与北京时间，不依赖运行机器的本地时区', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { userId: 1n, teamId: 7n, role: 'owner' },
    ]);
    prisma.meeting.count.mockResolvedValue(4);
    prisma.meeting.findMany.mockResolvedValue([
      buildMeeting({ heldAt: new Date(now.getTime() + 1000) }),
      buildMeeting({ heldAt: new Date(now.getTime() - 1000) }),
      buildMeeting({ heldAt: new Date(now.getTime() - 121 * 60_000) }),
      buildMeeting({ heldAt: null }),
    ]);

    const result = await service.list('1', { page: 1, size: 10 });

    expect(result.list.map((item) => item.status)).toEqual([
      'upcoming',
      'ongoing',
      'ended',
      'unscheduled',
    ]);
    expect(result.list[0].heldAt).toBe('2026-11-24 00:00:01');
  });
});

/**
 * 未读角标（Issue #71 M-2）。
 *
 * 口径与消息页完全一致：按 conversation_member.last_read_at 算，
 * 自己发的消息因为推进了 last_read_at 而不计未读。
 *
 * 关键约束：**不能有 N+1**——列表一页 100 场会议，
 * 查库次数必须与会议数无关（用例里断言 conversation.findMany / message.findMany
 * 各只调一次）。
 */
describe('MeetingsService 未读角标（Issue #71 M-2）', () => {
  it('按 last_read_at 统计讨论区未读数', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { userId: 1n, teamId: 7n, role: 'owner' },
    ]);
    prisma.meeting.count.mockResolvedValue(1);
    prisma.meeting.findMany.mockResolvedValue([buildMeeting({ id: 5n })]);

    // 我参与的会议讨论区（会话 id 90），已读位点在 t1
    const t1 = new Date('2026-11-24T00:00:00Z');
    prisma.conversation.findMany.mockResolvedValue([
      {
        id: 90n,
        refId: 5n,
        members: [{ lastReadAt: t1 }],
      },
    ]);
    // 3 条消息：2 条在已读位点之后（未读），1 条在之前（已读）
    prisma.message.findMany.mockResolvedValue([
      { conversationId: 90n, createdAt: new Date('2026-11-24T01:00:00Z') },
      { conversationId: 90n, createdAt: new Date('2026-11-24T02:00:00Z') },
      { conversationId: 90n, createdAt: new Date('2026-11-23T01:00:00Z') },
    ]);

    const result = await service.list('1', { page: 1, size: 10 });

    expect(result.list[0].unreadCount).toBe(2);
  });

  it('多场会议并排计数准确（每场各自的讨论区）', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { userId: 1n, teamId: 7n, role: 'owner' },
    ]);
    prisma.meeting.count.mockResolvedValue(2);
    prisma.meeting.findMany.mockResolvedValue([
      buildMeeting({ id: 5n }),
      buildMeeting({ id: 6n }),
    ]);

    prisma.conversation.findMany.mockResolvedValue([
      { id: 90n, refId: 5n, members: [{ lastReadAt: null }] },
      { id: 91n, refId: 6n, members: [{ lastReadAt: null }] },
    ]);
    prisma.message.findMany.mockResolvedValue([
      { conversationId: 90n, createdAt: new Date('2026-11-24T01:00:00Z') },
      { conversationId: 90n, createdAt: new Date('2026-11-24T02:00:00Z') },
      { conversationId: 91n, createdAt: new Date('2026-11-24T01:00:00Z') },
    ]);

    const result = await service.list('1', { page: 1, size: 10 });

    const byId = new Map(
      result.list.map((item) => [item.id, item.unreadCount]),
    );
    expect(byId.get('5')).toBe(2);
    expect(byId.get('6')).toBe(1);
  });

  it('无 N+1：查库次数与会议数无关（各只查一次）', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { userId: 1n, teamId: 7n, role: 'owner' },
    ]);
    prisma.meeting.count.mockResolvedValue(3);
    prisma.meeting.findMany.mockResolvedValue([
      buildMeeting({ id: 5n }),
      buildMeeting({ id: 6n }),
      buildMeeting({ id: 7n }),
    ]);
    prisma.conversation.findMany.mockResolvedValue([
      { id: 90n, refId: 5n, members: [{ lastReadAt: null }] },
      { id: 91n, refId: 6n, members: [{ lastReadAt: null }] },
      { id: 92n, refId: 7n, members: [{ lastReadAt: null }] },
    ]);
    prisma.message.findMany.mockResolvedValue([
      { conversationId: 90n, createdAt: new Date('2026-11-24T01:00:00Z') },
    ]);

    await service.list('1', { page: 1, size: 10 });

    expect(prisma.conversation.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.message.findMany).toHaveBeenCalledTimes(1);
  });

  it('没有讨论区的会议未读为 0（不报错）', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([{ userId: 1n, teamId: 7n }]);
    prisma.meeting.count.mockResolvedValue(1);
    prisma.meeting.findMany.mockResolvedValue([buildMeeting({ id: 5n })]);
    prisma.conversation.findMany.mockResolvedValue([]);

    const result = await service.list('1', { page: 1, size: 10 });

    expect(result.list[0].unreadCount).toBe(0);
  });

  /**
   * Issue #108 D4 防复发：从未打开过讨论区的组员看不到未读角标。
   *
   * 根因：`conversation.findMany` 的 `where.members.some` 要求
   * conversation_member 里已有我的行，而这一行是「第一次进讨论区」才建的。
   * 于是没进过讨论区的人永远统计不到未读——角标对他们形同虚设。
   */
  it('从未进过讨论区（members 为空）仍统计他人未读，并排除本人消息', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([{ userId: 1n, teamId: 7n }]);
    prisma.meeting.count.mockResolvedValue(1);
    prisma.meeting.findMany.mockResolvedValue([buildMeeting({ id: 5n })]);

    // 我还没打开过讨论区 → 会话行存在，但 members 里没有我
    prisma.conversation.findMany.mockResolvedValue([
      { id: 90n, refId: 5n, members: [] },
    ]);
    // 别人发 1 条、我自己发 1 条：自己发的不算未读
    prisma.message.findMany.mockResolvedValue([
      {
        conversationId: 90n,
        senderId: 2n,
        createdAt: new Date('2026-11-24T01:00:00Z'),
      },
      {
        conversationId: 90n,
        senderId: 1n,
        createdAt: new Date('2026-11-24T02:00:00Z'),
      },
    ]);

    const result = await service.list('1', { page: 1, size: 10 });

    expect(result.list[0].unreadCount).toBe(1);

    // 关键：不能再靠 members.some 限定会话（否则没进过讨论区的人永远 0）
    const convArgs = prisma.conversation.findMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
    };
    expect(convArgs.where.members).toBeUndefined();
    expect(convArgs.where.type).toBe('meeting');
    expect(convArgs.where.refId).toEqual({ in: [5n] });

    // 本人消息在 DB 层就排除（内存循环再兜一层，见实现）
    const msgArgs = prisma.message.findMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
    };
    expect(msgArgs.where.senderId).toEqual({ not: 1n });

    // 仍然各查一次，没有 N+1
    expect(prisma.conversation.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.message.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('MeetingsService.list 的 from/to 与 order（docs/01 会议列表口径）', () => {
  /** 打通主查询，count/findMany 入参原样可断言 */
  function mockListQuery(prisma: ReturnType<typeof createService>['prisma']) {
    prisma.meeting.count.mockResolvedValue(0);
    prisma.meeting.findMany.mockResolvedValue([]);
  }

  it('from/to 换成北京时间自然日的 UTC 区间：D = [D-1 16:00 UTC, D 16:00 UTC)', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { userId: 1n, teamId: 7n, role: 'owner' },
    ]);
    mockListQuery(prisma);

    await service.list('1', { from: '2026-11-09', to: '2026-11-10' });

    const where = (
      prisma.meeting.count.mock.calls[0][0] as { where: { heldAt: unknown } }
    ).where.heldAt as { gte: Date; lt: Date };
    // 11-09 当天零点（含）= 11-08 16:00 UTC
    expect(where.gte.toISOString()).toBe('2026-11-08T16:00:00.000Z');
    // 11-10 次日零点（不含）= 11-10 16:00 UTC，恰好把 to 当天整日包进来
    expect(where.lt.toISOString()).toBe('2026-11-10T16:00:00.000Z');
  });

  it.each([
    ['只传 from', { from: '2026-11-09' }],
    ['只传 to', { to: '2026-11-10' }],
  ])('%s 也各自生效', async (_label, query: { from?: string; to?: string }) => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { userId: 1n, teamId: 7n, role: 'owner' },
    ]);
    mockListQuery(prisma);

    await service.list('1', query);

    const where = (
      prisma.meeting.count.mock.calls[0][0] as {
        where: { heldAt: Record<string, Date> };
      }
    ).where.heldAt;
    if (query.from) {
      expect(where.gte.toISOString()).toBe('2026-11-08T16:00:00.000Z');
      expect(where.lt).toBeUndefined();
    } else {
      expect(where.lt.toISOString()).toBe('2026-11-10T16:00:00.000Z');
      expect(where.gte).toBeUndefined();
    }
  });

  it('不存在的日期（2026-02-30）与 from 晚于 to 都是 400，且不触达数据库', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { userId: 1n, teamId: 7n, role: 'owner' },
    ]);

    await expectBizError(
      service.list('1', { from: '2026-02-30' }),
      400,
      'from/to 必须为有效的日期（yyyy-MM-dd）',
    );
    await expectBizError(
      service.list('1', { from: '2026-11-10', to: '2026-11-09' }),
      400,
      'from 不能晚于 to',
    );
    await expectBizError(
      service.list('1', { to: '2026-13-01' }),
      400,
      'from/to 必须为有效的日期（yyyy-MM-dd）',
    );
    expect(prisma.meeting.count).not.toHaveBeenCalled();
    expect(prisma.meeting.findMany).not.toHaveBeenCalled();
  });

  it('order=asc 按召开时间正序，默认仍是倒序；id 作为次级排序稳定分页', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findMany.mockResolvedValue([
      { userId: 1n, teamId: 7n, role: 'owner' },
    ]);
    mockListQuery(prisma);

    await service.list('1', { order: 'asc' });
    expect(prisma.meeting.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ orderBy: [{ heldAt: 'asc' }, { id: 'asc' }] }),
    );

    await service.list('1', {});
    expect(prisma.meeting.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        orderBy: [{ heldAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });
});
