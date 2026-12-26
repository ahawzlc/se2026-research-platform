import { ConversationsService } from './conversations.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RT_EVENT } from '../realtime/realtime.events';

/** 消息行快照 */
interface MessageRow {
  id: bigint;
  conversationId: bigint;
  senderId: bigint;
  content: string;
  msgType: string;
  createdAt: Date;
  sender: { username: string; nickname: string };
  /** 附件快照（文件消息才有；附件被逻辑删除时后端不下发 file 字段） */
  file?: {
    id: bigint;
    originalName: string;
    url: string | null;
    size: bigint;
    mimeType: string | null;
    deleted: number;
  } | null;
  /** 引用目标数组（Issue #70 C-2；引用消息才有，落在 message.refs JSON 列） */
  refs?: unknown;
}

function createService() {
  const tx = {
    message: {
      create: jest.fn<Promise<MessageRow>, [unknown]>(),
    },
    conversation: {
      update: jest.fn<Promise<unknown>, [unknown]>(),
    },
    conversationMember: {
      updateMany: jest.fn<Promise<{ count: number }>, [unknown]>(),
    },
  };
  // 实时推送桩（卡 W-2）：记录推送调用，供用例断言
  const realtime = {
    emitToUser: jest.fn<void, [bigint | string, string, unknown]>(),
    emitToConversation: jest.fn<void, [bigint | string, string, unknown]>(),
  };
  const prisma = {
    conversation: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
      create: jest.fn<Promise<{ id: bigint }>, [unknown]>(),
      count: jest.fn<Promise<number>, [unknown]>(),
      update: jest.fn<Promise<unknown>, [unknown]>(),
    },
    conversationMember: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
      create: jest.fn<Promise<unknown>, [unknown]>(),
      update: jest.fn<Promise<unknown>, [unknown]>(),
      updateMany: jest.fn<Promise<{ count: number }>, [unknown]>(),
    },
    message: {
      create: jest.fn<Promise<unknown>, [unknown]>(),
      count: jest.fn<Promise<number>, [unknown]>(),
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    meeting: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    file: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
    },
    teamMember: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    friendship: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    user: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
    },
    project: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    achievement: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    literature: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    task: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    team: {
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const service = new ConversationsService(
    prisma as unknown as PrismaService,
    realtime as unknown as RealtimeService,
  );
  return { service, prisma, tx, realtime };
}

describe('ConversationsService.ensureAnchorConversation', () => {
  it('并发创建撞唯一索引时回查已存在的那条（不抛错、不建第二个）', async () => {
    const { service, prisma } = createService();
    // 第一次查不到 → 插入时撞上 uk_conversation_anchor（另一个请求刚插进去）
    prisma.conversation.findFirst.mockResolvedValueOnce(null);
    prisma.conversation.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    );
    // 冲突后回查拿到对方建好的那条
    prisma.conversation.findFirst.mockResolvedValueOnce({ id: 42n });

    const id = await service.ensureAnchorConversation(
      'meeting',
      'meeting',
      7n,
      '会议「需求评审」讨论区',
    );

    expect(id).toBe(42n);
    expect(prisma.conversation.create).toHaveBeenCalledTimes(1);
    expect(prisma.conversation.findFirst).toHaveBeenCalledTimes(2);
    // 回查用的就是 (type, refType, refId) 这个唯一键
    const retryArgs = prisma.conversation.findFirst.mock.calls[1][0] as {
      where: { type: string; refType: string; refId: bigint; deleted: number };
    };
    expect(retryArgs.where).toMatchObject({
      type: 'meeting',
      refType: 'meeting',
      refId: 7n,
      deleted: 0,
    });
  });

  it('已存在锚定会话时直接返回，不尝试插入', async () => {
    const { service, prisma } = createService();
    prisma.conversation.findFirst.mockResolvedValue({ id: 9n });

    const id = await service.ensureAnchorConversation('group', 'project', 3n);

    expect(id).toBe(9n);
    expect(prisma.conversation.create).not.toHaveBeenCalled();
  });
});

describe('ConversationsService.ensureMember', () => {
  it('并发下成员已由另一个请求插入（uk_conversation_member 冲突）→ 不抛错', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue(null);
    prisma.conversationMember.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    );

    await expect(service.ensureMember(1n, 2n)).resolves.toBeUndefined();
    expect(prisma.conversationMember.create).toHaveBeenCalledTimes(1);
  });

  it('成员已存在（未删除）→ 不插入、不更新', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({
      id: 5n,
      deleted: 0,
    });

    await service.ensureMember(1n, 2n);

    expect(prisma.conversationMember.create).not.toHaveBeenCalled();
    expect(prisma.conversationMember.update).not.toHaveBeenCalled();
  });

  it('成员被逻辑删除 → 恢复（deleted 置 0）', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({
      id: 5n,
      deleted: 1,
    });
    prisma.conversationMember.update.mockResolvedValue({});

    await service.ensureMember(1n, 2n);

    expect(prisma.conversationMember.update).toHaveBeenCalledWith({
      where: { id: 5n },
      data: { deleted: 0 },
    });
  });
});

describe('ConversationsService.ensureGroupConversation', () => {
  it('项目不存在 → 404', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue(null);
    await expect(
      service.ensureGroupConversation('1', { projectId: '99' }),
    ).rejects.toMatchObject({ code: 404, message: '项目不存在' });
  });

  it('不是团队成员 → 403', async () => {
    const { service, prisma } = createService();
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue(null);
    await expect(
      service.ensureGroupConversation('1', { projectId: '3' }),
    ).rejects.toMatchObject({ code: 403 });
  });
});

describe('ConversationsService.ensurePrivateConversation', () => {
  it('自己和自己 → 400', async () => {
    const { service } = createService();
    await expect(
      service.ensurePrivateConversation('1', { peerUserId: '1' }),
    ).rejects.toMatchObject({ code: 400 });
  });

  /**
   * 线③ 卡 E-3 改了口径：私信不再要求同组，
   * 任何登录用户都能给任何其他登录用户发私信（首次打招呼模式）。
   */
  it('对方不存在 → 404', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(
      service.ensurePrivateConversation('1', { peerUserId: '2' }),
    ).rejects.toMatchObject({ code: 404, message: '用户不存在' });
  });

  it('对方与我不在同一课题组 → 仍可创建（不再要求同组）', async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue({ id: 2n });
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    prisma.teamMember.findFirst.mockResolvedValue(null); // 对方不在本组
    prisma.conversation.findFirst.mockResolvedValue(null); // 尚无会话
    prisma.conversation.create.mockResolvedValue({ id: 5n });
    prisma.conversationMember.findFirst.mockResolvedValue(null);
    prisma.conversationMember.create.mockResolvedValue({});
    prisma.conversation.findFirst.mockResolvedValue({
      id: 5n,
      type: 'private',
      title: null,
      refType: null,
      refId: null,
      updatedAt: new Date('2026-11-23T02:00:00Z'),
      members: [{ lastReadAt: null }],
    });
    prisma.conversationMember.findMany.mockResolvedValue([
      {
        conversationId: 5n,
        userId: 2n,
        user: { username: 'lisi', nickname: '李四' },
      },
    ]);
    prisma.message.findFirst.mockResolvedValue(null);
    prisma.message.count.mockResolvedValue(0);

    const result = await service.ensurePrivateConversation('1', {
      peerUserId: '2',
    });
    expect(result.id).toBe('5');
    expect(result.peerUserId).toBe('2');
  });
});

describe('ConversationsService.sendConversationMessage', () => {
  it('发消息：写 message + 刷新 conversation.updatedAt + 推进发送者 lastReadAt，且不写埋点', async () => {
    const { service, prisma, tx } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    tx.message.create.mockResolvedValue({
      id: 100n,
      conversationId: 5n,
      senderId: 1n,
      content: 'hello',
      msgType: 'text',
      createdAt: new Date('2026-11-11T10:00:00Z'),
      sender: { username: 'zhangsan', nickname: '张三' },
    });

    const result = await service.sendConversationMessage('1', '5', 'hello');

    expect(result.id).toBe('100');
    expect(result.content).toBe('hello');

    // 读 mock.calls 显式断言，避免 expect.any(Date) 触发 no-unsafe-assignment
    const updateCalls = tx.conversation.update.mock.calls as unknown as Array<
      [{ where: { id: bigint }; data: { updatedAt: Date } }]
    >;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].where).toEqual({ id: 5n });
    expect(updateCalls[0][0].data.updatedAt).toBeInstanceOf(Date);

    const readCalls = tx.conversationMember.updateMany.mock
      .calls as unknown as Array<
      [
        {
          where: {
            conversationId: bigint;
            userId: bigint;
            deleted: number;
          };
          data: { lastReadAt: Date };
        },
      ]
    >;
    expect(readCalls).toHaveLength(1);
    expect(readCalls[0][0].where).toEqual({
      conversationId: 5n,
      userId: 1n,
      deleted: 0,
    });
    expect(readCalls[0][0].data.lastReadAt).toBeInstanceOf(Date);

    // 零埋点：tx 里根本没有 activityLog
    expect(tx).not.toHaveProperty('activityLog');
  });
});

describe('ConversationsService.listUnread', () => {
  it('按 lastReadAt 统计未读数', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findMany.mockResolvedValue([
      {
        conversationId: 5n,
        lastReadAt: new Date('2026-11-11T00:00:00Z'),
      },
      { conversationId: 6n, lastReadAt: null },
    ]);
    prisma.message.count.mockResolvedValueOnce(3).mockResolvedValueOnce(0);

    const result = await service.listUnread('1');
    expect(result).toEqual([{ conversationId: '5', unreadCount: 3 }]);

    const countCalls = prisma.message.count.mock.calls as unknown as Array<
      [{ where: Record<string, unknown> }]
    >;
    expect(countCalls).toHaveLength(2);
    expect(countCalls[1][0].where).toEqual({
      conversationId: 6n,
      deleted: 0,
    });
  });
});

describe('ConversationsService.markRead', () => {
  it('非会话成员 → 404', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue(null);
    await expect(service.markRead('1', '5')).rejects.toMatchObject({
      code: 404,
      message: '会话不存在',
    });
  });
});

describe('ConversationsService.listConversations', () => {
  it('private 会话按查看者解析对方昵称作 title（共享 title 列为空）', async () => {
    const { service, prisma } = createService();
    prisma.conversation.count.mockResolvedValue(1);
    prisma.conversation.findMany.mockResolvedValue([
      {
        id: 9n,
        type: 'private',
        title: null,
        refType: 'private',
        refId: null,
        updatedAt: new Date('2026-11-17T10:00:00Z'),
        members: [{ lastReadAt: null }],
      },
    ]);
    prisma.message.findFirst.mockResolvedValue(null);
    prisma.message.count.mockResolvedValue(2);
    // fillPrivateTitles：查列表内 private 会话的对方成员（一次 in 查询，排除查看者）
    prisma.conversationMember.findMany.mockResolvedValue([
      {
        conversationId: 9n,
        userId: 2n,
        user: { username: 'c5mate', nickname: 'C5 Mate' },
      },
    ]);

    const result = await service.listConversations('1', {});
    expect(result.total).toBe(1);
    expect(result.list[0].title).toBe('C5 Mate');
    expect(result.list[0].peerUserId).toBe('2');
    expect(result.list[0].unreadCount).toBe(2);
    expect(result.list[0].lastMessage).toBe('');

    const peerQuery = prisma.conversationMember.findMany.mock.calls[0][0] as {
      where: {
        conversationId: { in: bigint[] };
        userId: { not: bigint };
        deleted: number;
      };
    };
    expect(peerQuery.where.conversationId.in).toEqual([9n]);
    expect(peerQuery.where.userId.not).toBe(1n);
  });

  it('非 private 会话不触发对方成员查询', async () => {
    const { service, prisma } = createService();
    prisma.conversation.count.mockResolvedValue(1);
    prisma.conversation.findMany.mockResolvedValue([
      {
        id: 10n,
        type: 'group',
        title: 'C5 Verify Project',
        refType: 'project',
        refId: 1n,
        updatedAt: new Date('2026-11-17T10:00:00Z'),
        members: [{ lastReadAt: null }],
      },
    ]);
    prisma.message.findFirst.mockResolvedValue(null);
    prisma.message.count.mockResolvedValue(0);

    const result = await service.listConversations('1', {});
    expect(result.list[0].title).toBe('C5 Verify Project');
    expect(result.list[0].peerUserId).toBe('');
    expect(prisma.conversationMember.findMany).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 线③ 卡 F-1：会议讨论区
// ---------------------------------------------------------------------------

describe('ConversationsService.ensureMeetingConversation', () => {
  it('会议不存在 → 404', async () => {
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue(null);
    await expect(
      service.ensureMeetingConversation('1', { meetingId: '99' }),
    ).rejects.toMatchObject({ code: 404, message: '会议不存在' });
  });

  it('会议所属项目已被逻辑删除 → 404', async () => {
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue({
      id: 3n,
      title: '需求评审',
      project: { id: 1n, name: 'P', teamId: 7n, deleted: 1 },
    });
    await expect(
      service.ensureMeetingConversation('1', { meetingId: '3' }),
    ).rejects.toMatchObject({ code: 404 });
  });

  it('不是会议所属团队的成员 → 403', async () => {
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue({
      id: 3n,
      title: '需求评审',
      project: { id: 1n, name: 'P', teamId: 7n, deleted: 0 },
    });
    prisma.teamMember.findFirst.mockResolvedValue(null);
    await expect(
      service.ensureMeetingConversation('1', { meetingId: '3' }),
    ).rejects.toMatchObject({ code: 403 });
  });

  it('创建/获取 meeting 类型会话，refType/refId 指向会议，title 带会议名', async () => {
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue({
      id: 3n,
      title: '需求评审',
      project: { id: 1n, name: 'P', teamId: 7n, deleted: 0 },
    });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });
    prisma.conversation.findFirst.mockResolvedValueOnce(null); // 尚无会话
    prisma.conversation.create.mockResolvedValue({ id: 20n });
    prisma.conversationMember.findFirst.mockResolvedValue(null);
    prisma.conversationMember.create.mockResolvedValue({});
    prisma.conversation.findFirst.mockResolvedValue({
      id: 20n,
      type: 'meeting',
      title: '会议「需求评审」讨论区',
      refType: 'meeting',
      refId: 3n,
      updatedAt: new Date('2026-11-27T10:00:00Z'),
      members: [{ lastReadAt: null }],
    });
    prisma.message.findFirst.mockResolvedValue(null);
    prisma.message.count.mockResolvedValue(0);

    const result = await service.ensureMeetingConversation('1', {
      meetingId: '3',
    });
    expect(result.id).toBe('20');
    expect(result.type).toBe('meeting');

    const createCalls = prisma.conversation.create.mock
      .calls as unknown as Array<
      [
        {
          data: { type: string; refType: string; refId: bigint; title: string };
        },
      ]
    >;
    expect(createCalls[0][0].data.type).toBe('meeting');
    expect(createCalls[0][0].data.refType).toBe('meeting');
    expect(createCalls[0][0].data.refId).toBe(3n);
  });
});

describe('ConversationsService.assertMessageAllowed（会议讨论区只读）', () => {
  /** 构造一个已结束的会议（开始时间在 3 小时前，超过 120 分钟窗口） */
  const endedMeeting = {
    heldAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
  };

  it('会议已结束 → 403（讨论区只读）', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'meeting',
      refId: 3n,
    });
    prisma.meeting.findFirst.mockResolvedValue(endedMeeting);

    await expect(
      service.sendConversationMessage('1', '5', '还能说吗'),
    ).rejects.toMatchObject({
      code: 403,
      message: '会议已结束，讨论区只读，不能再发言',
    });
  });

  it('会议进行中 → 允许发言', async () => {
    const { service, prisma, tx } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'meeting',
      refId: 3n,
    });
    prisma.meeting.findFirst.mockResolvedValue({
      heldAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    tx.message.create.mockResolvedValue({
      id: 100n,
      conversationId: 5n,
      senderId: 1n,
      content: '还能说',
      msgType: 'text',
      createdAt: new Date('2026-11-27T10:00:00Z'),
      sender: { username: 'zhangsan', nickname: '张三' },
    });

    const result = await service.sendConversationMessage('1', '5', '还能说');
    expect(result.id).toBe('100');
  });

  it('会议未排期（heldAt 为空）→ 不算结束，可发言', async () => {
    const { service, prisma, tx } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'meeting',
      refId: 3n,
    });
    prisma.meeting.findFirst.mockResolvedValue({ heldAt: null });
    tx.message.create.mockResolvedValue({
      id: 101n,
      conversationId: 5n,
      senderId: 1n,
      content: '待定会议也能聊',
      msgType: 'text',
      createdAt: new Date('2026-11-27T10:00:00Z'),
      sender: { username: 'zhangsan', nickname: '张三' },
    });

    const result = await service.sendConversationMessage(
      '1',
      '5',
      '待定会议也能聊',
    );
    expect(result.id).toBe('101');
  });

  it('private 会话不受会议只读规则影响（不查 meeting 表）', async () => {
    const { service, prisma, tx } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'private',
      refId: null,
    });
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.message.count.mockResolvedValue(0); // 该方向还没发过 → 不限流
    tx.message.create.mockResolvedValue({
      id: 102n,
      conversationId: 5n,
      senderId: 1n,
      content: '私信照常',
      msgType: 'text',
      createdAt: new Date('2026-11-27T10:00:00Z'),
      sender: { username: 'zhangsan', nickname: '张三' },
    });

    const result = await service.sendConversationMessage('1', '5', '私信照常');
    expect(result.id).toBe('102');
    expect(prisma.meeting.findFirst).not.toHaveBeenCalled();
  });

  it('会议已被删除 → 403（讨论区只读，评审意见）', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'meeting',
      refId: 3n,
    });
    // 已删除但**未结束**（开始时间就在刚才）——最能说明问题的一组：
    // 只看「是否结束」的话，这里会被放行。
    prisma.meeting.findFirst.mockResolvedValue({
      heldAt: new Date(),
      deleted: 1,
    });

    await expect(
      service.sendConversationMessage('1', '5', '会议没了还能说吗'),
    ).rejects.toMatchObject({
      code: 403,
      message: '会议已删除，讨论区只读，不能再发言',
    });
  });

  it('会议行已不存在 → 403（不放行）', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'meeting',
      refId: 3n,
    });
    prisma.meeting.findFirst.mockResolvedValue(null);

    await expect(
      service.sendConversationMessage('1', '5', '幽灵会议'),
    ).rejects.toMatchObject({ code: 403 });
  });
});

describe('ConversationsService.isMeetingDiscussionReadOnly', () => {
  it('会议已结束 → 只读，并给出原因', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'meeting',
      refId: 3n,
    });
    prisma.meeting.findFirst.mockResolvedValue({
      heldAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
      deleted: 0,
    });

    const result = await service.isMeetingDiscussionReadOnly('1', '5');
    expect(result.readOnly).toBe(true);
    expect(result.reason).toBe('会议已结束，讨论区只读');
  });

  it('会议已删除 → 只读，原因与「已结束」不同', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'meeting',
      refId: 3n,
    });
    prisma.meeting.findFirst.mockResolvedValue({
      heldAt: new Date(),
      deleted: 1,
    });

    const result = await service.isMeetingDiscussionReadOnly('1', '5');
    expect(result.readOnly).toBe(true);
    expect(result.reason).toBe('会议已删除，讨论区只读');
  });

  it('会议未结束 → 可发言（readOnly=false，reason 为空）', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'meeting',
      refId: 3n,
    });
    prisma.meeting.findFirst.mockResolvedValue({
      heldAt: new Date(),
      deleted: 0,
    });

    const result = await service.isMeetingDiscussionReadOnly('1', '5');
    expect(result.readOnly).toBe(false);
    expect(result.reason).toBe('');
  });

  it('会议未排期 → 可发言', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'meeting',
      refId: 3n,
    });
    prisma.meeting.findFirst.mockResolvedValue({ heldAt: null, deleted: 0 });

    const result = await service.isMeetingDiscussionReadOnly('1', '5');
    expect(result.readOnly).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 线③ 收尾：文件消息
// ---------------------------------------------------------------------------

describe('ConversationsService.sendConversationMessage（文件消息）', () => {
  it('带 fileId → msgType 为 file，并写 file_id', async () => {
    const { service, prisma, tx } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'group',
      refId: null,
    });
    prisma.file.findFirst.mockResolvedValue({ id: 8n, uploaderId: 1n });
    tx.message.create.mockResolvedValue({
      id: 200n,
      conversationId: 5n,
      senderId: 1n,
      content: '会议纪要',
      msgType: 'file',
      createdAt: new Date('2026-11-27T10:00:00Z'),
      sender: { username: 'zhangsan', nickname: '张三' },
      file: {
        id: 8n,
        originalName: '纪要.pdf',
        url: '/api/v1/files/2026/11/27/abc.pdf',
        size: 1024n,
        mimeType: 'application/pdf',
        deleted: 0,
      },
    });

    const result = await service.sendConversationMessage(
      '1',
      '5',
      '会议纪要',
      '8',
    );

    expect(result.msgType).toBe('file');
    expect(result.file?.originalName).toBe('纪要.pdf');
    expect(result.file?.url).toBe('/api/v1/files/2026/11/27/abc.pdf');
    expect(result.file?.size).toBe('1024');

    const createCalls = tx.message.create.mock.calls as unknown as Array<
      [{ data: { msgType: string; fileId?: bigint } }]
    >;
    expect(createCalls[0][0].data.msgType).toBe('file');
    expect(createCalls[0][0].data.fileId).toBe(8n);
  });

  it('附件不存在 → 400', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'group',
      refId: null,
    });
    prisma.file.findFirst.mockResolvedValue(null);
    await expect(
      service.sendConversationMessage('1', '5', '附件', '8'),
    ).rejects.toMatchObject({ code: 400, message: '附件不存在' });
  });

  it('引用他人上传的附件 → 403', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'group',
      refId: null,
    });
    prisma.file.findFirst.mockResolvedValue({ id: 8n, uploaderId: 99n });
    await expect(
      service.sendConversationMessage('1', '5', '附件', '8'),
    ).rejects.toMatchObject({
      code: 403,
      message: '只能发送自己上传的附件',
    });
  });

  /**
   * 评审的用例缺口：引用**已逻辑删除**的附件。
   *
   * resolveOwnFile 的 where 带了 deleted: 0，所以逻辑删除的附件查不出来，
   * 走到「附件不存在」→ 400。这里把它钉住——万一哪天有人把 deleted 条件去掉，
   * 已删除的附件就能被重新挂到消息上。
   */
  it('引用已逻辑删除的附件 → 400（附件不存在）', async () => {
    const { service, prisma } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'group',
      refId: null,
    });
    // deleted: 0 的查询查不到已删除的附件 → findFirst 返回 null
    prisma.file.findFirst.mockResolvedValue(null);
    await expect(
      service.sendConversationMessage('1', '5', '附件', '8'),
    ).rejects.toMatchObject({ code: 400, message: '附件不存在' });
    // 关键：查附件时必须带上 deleted: 0
    const fileQuery = prisma.file.findFirst.mock.calls[0][0] as {
      where: { id: bigint; deleted: number };
    };
    expect(fileQuery.where.id).toBe(8n);
    expect(fileQuery.where.deleted).toBe(0);
  });

  it('不带 fileId → 普通文本消息，不写 file_id', async () => {
    const { service, prisma, tx } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'group',
      refId: null,
    });
    tx.message.create.mockResolvedValue({
      id: 201n,
      conversationId: 5n,
      senderId: 1n,
      content: '纯文本',
      msgType: 'text',
      createdAt: new Date('2026-11-27T10:00:00Z'),
      sender: { username: 'zhangsan', nickname: '张三' },
    });

    const result = await service.sendConversationMessage('1', '5', '纯文本');
    expect(result.msgType).toBe('text');
    expect(result.file).toBeUndefined();
    expect(prisma.file.findFirst).not.toHaveBeenCalled();
  });

  it('附件被逻辑删除 → 不返回 file 字段（前端降级为纯文本，不给死链）', async () => {
    const { service, prisma } = createService();
    prisma.message.findMany.mockResolvedValue([
      {
        id: 300n,
        conversationId: 5n,
        senderId: 1n,
        content: '已删除的附件',
        msgType: 'file',
        createdAt: new Date('2026-11-27T10:00:00Z'),
        sender: { username: 'zhangsan', nickname: '张三' },
        file: {
          id: 8n,
          originalName: '纪要.pdf',
          url: '/api/v1/files/2026/11/27/abc.pdf',
          size: 1024n,
          mimeType: 'application/pdf',
          deleted: 1,
        },
      },
    ]);

    const result = await service.listMessages(5n, 50);
    expect(result[0].msgType).toBe('file');
    expect(result[0].file).toBeUndefined();
  });
});

/**
 * 卡 W-2（线③）：实时推送。
 *
 * 发消息后要推两路：
 *   - 会话房间 `conv:<id>`：已打开该会话的客户端实时追加气泡；
 *   - 每个成员的个人房间 `user:<id>`：未打开该会话的客户端实时累加未读角标。
 *
 * 自己发的消息**不计未读**（unreadIncrement = 0）。
 */
describe('ConversationsService 实时推送（卡 W-2）', () => {
  function primeSend(
    prisma: ReturnType<typeof createService>['prisma'],
    tx: ReturnType<typeof createService>['tx'],
  ) {
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'group',
      refId: null,
    });
    tx.message.create.mockResolvedValue({
      id: 400n,
      conversationId: 5n,
      senderId: 1n,
      content: '实时消息',
      msgType: 'text',
      createdAt: new Date('2026-12-04T03:00:00Z'),
      sender: { username: 'zhangsan', nickname: '张三' },
    });
  }

  it('发消息 → 推给会话房间（message:new）', async () => {
    const { service, prisma, tx, realtime } = createService();
    primeSend(prisma, tx);

    await service.sendConversationMessage('1', '5', '实时消息');

    expect(realtime.emitToConversation).toHaveBeenCalledWith(
      5n,
      RT_EVENT.MESSAGE_NEW,
      expect.objectContaining({
        id: '400',
        conversationId: '5',
        content: '实时消息',
      }),
    );
  });

  it('发消息 → 推给每个成员的个人房间，自己那路 unreadIncrement = 0', async () => {
    const { service, prisma, tx, realtime } = createService();
    primeSend(prisma, tx);
    // 成员：发送者 1n 与对方 2n
    prisma.conversationMember.findMany.mockResolvedValue([
      { userId: 1n },
      { userId: 2n },
    ]);

    await service.sendConversationMessage('1', '5', '实时消息');

    expect(realtime.emitToUser).toHaveBeenCalledTimes(2);
    // 自己：不计未读
    expect(realtime.emitToUser).toHaveBeenCalledWith(
      1n,
      RT_EVENT.MESSAGE_NEW,
      expect.objectContaining({ unreadIncrement: 0 }),
    );
    // 对方：未读 +1
    expect(realtime.emitToUser).toHaveBeenCalledWith(
      2n,
      RT_EVENT.MESSAGE_NEW,
      expect.objectContaining({ unreadIncrement: 1 }),
    );
  });

  it('标记已读 → 推 conversation:read（多标签页角标同步归零）', async () => {
    const { service, prisma, realtime } = createService();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });

    await service.markRead('1', '5');

    expect(realtime.emitToUser).toHaveBeenCalledWith(
      '1',
      RT_EVENT.CONVERSATION_READ,
      expect.objectContaining({ conversationId: '5' }),
    );
  });
});

/**
 * 引用消息（Issue #70 C-2）。
 *
 * 引用落在 `message.refs` JSON 列（卡 A-1 冻结版）：
 * `[{"type":"project|achievement|literature|task","id":"…"}]`，**零表结构改动**。
 */
describe('ConversationsService 引用消息（Issue #70 C-2）', () => {
  function primeSend(
    prisma: ReturnType<typeof createService>['prisma'],
    tx: ReturnType<typeof createService>['tx'],
  ) {
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.conversation.findFirst.mockResolvedValue({
      type: 'group',
      refId: null,
    });
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    tx.message.create.mockResolvedValue({
      id: 500n,
      conversationId: 5n,
      senderId: 1n,
      content: '看看这个项目',
      msgType: 'text',
      createdAt: new Date('2026-12-04T05:00:00Z'),
      sender: { username: 'zhangsan', nickname: '张三' },
      refs: [{ type: 'project', id: '88' }],
    });
  }

  it('带 refs → 写入 message.refs JSON 列（卡 A-1 冻结版）', async () => {
    const { service, prisma, tx } = createService();
    primeSend(prisma, tx);
    prisma.project.findFirst.mockResolvedValue({ id: 88n, teamId: 7n });

    const result = await service.sendConversationMessage(
      '1',
      '5',
      '看看这个项目',
      undefined,
      [{ type: 'project', id: '88' }],
    );

    const createCalls = tx.message.create.mock.calls as unknown as Array<
      [{ data: { refs?: unknown } }]
    >;
    expect(createCalls[0][0].data.refs).toEqual([
      { type: 'project', id: '88' },
    ]);
    expect(result.refs[0].type).toBe('project');
    expect(result.refs[0].id).toBe('88');
  });

  it('带多个 refs → 全部写入 refs 数组', async () => {
    const { service, prisma, tx } = createService();
    primeSend(prisma, tx);
    prisma.project.findFirst.mockResolvedValue({ id: 88n, teamId: 7n });
    prisma.literature.findFirst.mockResolvedValue({ id: 66n, teamId: 7n });
    // 让 mock 的返回值**回显实际写入的 refs**（真实 DB 会这样）
    tx.message.create.mockImplementation(
      (args: { data: { refs?: unknown } }) => {
        void args;
        return Promise.resolve({
          id: 500n,
          conversationId: 5n,
          senderId: 1n,
          content: '项目和文献',
          msgType: 'text',
          createdAt: new Date('2026-12-04T05:00:00Z'),
          sender: { username: 'zhangsan', nickname: '张三' },
          refs: args.data.refs ?? null,
        });
      },
    );

    const result = await service.sendConversationMessage(
      '1',
      '5',
      '项目和文献',
      undefined,
      [
        { type: 'project', id: '88' },
        { type: 'literature', id: '66' },
      ],
    );

    expect(result.refs).toHaveLength(2);
    expect(result.refs.map((r) => r.type)).toEqual(['project', 'literature']);
  });

  it('引用的目标不存在 → 400', async () => {
    const { service, prisma, tx } = createService();
    primeSend(prisma, tx);
    prisma.project.findFirst.mockResolvedValue(null);

    await expect(
      service.sendConversationMessage('1', '5', '引用', undefined, [
        { type: 'project', id: '88' },
      ]),
    ).rejects.toMatchObject({ code: 400, message: '引用的项目不存在' });
  });

  it('引用跨组的对象 → 403（无权）', async () => {
    const { service, prisma, tx } = createService();
    primeSend(prisma, tx);
    // 目标属于 9 组，我只在 7 组
    prisma.project.findFirst.mockResolvedValue({ id: 88n, teamId: 9n });

    await expect(
      service.sendConversationMessage('1', '5', '引用', undefined, [
        { type: 'project', id: '88' },
      ]),
    ).rejects.toMatchObject({ code: 403, message: '无权引用该项目的成员' });
  });

  it('引用目标已删除 → 标记 deleted（前端降级为「引用内容已删除」，不给死链）', async () => {
    const { service, prisma } = createService();
    prisma.message.findMany.mockResolvedValue([
      {
        id: 600n,
        conversationId: 5n,
        senderId: 1n,
        content: '引用已删除的项目',
        msgType: 'text',
        createdAt: new Date('2026-12-04T05:00:00Z'),
        sender: { username: 'zhangsan', nickname: '张三' },
        refs: [{ type: 'project', id: '88' }],
      },
    ]);
    // 目标查不到（已删除）
    prisma.project.findMany.mockResolvedValue([]);

    const result = await service.listMessages(5n, 50);
    expect(result[0].refs).toHaveLength(1);
    expect(result[0].refs[0].type).toBe('project');
    expect(result[0].refs[0].id).toBe('88');
    expect(result[0].refs[0].deleted).toBe(true);
    expect(result[0].refs[0].title).toBe('');
  });

  it('引用目标存在 → 下发 ref 卡片信息', async () => {
    const { service, prisma } = createService();
    prisma.message.findMany.mockResolvedValue([
      {
        id: 601n,
        conversationId: 5n,
        senderId: 1n,
        content: '引用项目',
        msgType: 'text',
        createdAt: new Date('2026-12-04T05:00:00Z'),
        sender: { username: 'zhangsan', nickname: '张三' },
        refs: [{ type: 'project', id: '88' }],
      },
    ]);
    prisma.project.findMany.mockResolvedValue([
      { id: 88n, name: '智能感知平台' },
    ]);

    const result = await service.listMessages(5n, 50);
    expect(result[0].refs).toEqual([
      {
        type: 'project',
        id: '88',
        title: '智能感知平台',
        projectName: '',
        deleted: false,
      },
    ]);
  });

  // Issue #127：任务引用（同一 JSON 列，扩展 type=task，不动表结构）
  it('发消息引用任务 → 校验通过后写入 refs（带任务标题与项目名下发）', async () => {
    const { service, prisma, tx } = createService();
    primeSend(prisma, tx);
    prisma.task.findFirst.mockResolvedValue({
      id: 88n,
      project: { teamId: 7n },
    });
    prisma.task.findMany.mockResolvedValue([
      { id: 88n, title: '写实验报告', project: { name: '感知项目' } },
    ]);
    tx.message.create.mockImplementation((args: { data: { refs?: unknown } }) =>
      Promise.resolve({
        id: 500n,
        conversationId: 5n,
        senderId: 1n,
        content: '看看这个任务',
        msgType: 'text',
        createdAt: new Date('2026-12-04T05:00:00Z'),
        sender: { username: 'zhangsan', nickname: '张三' },
        refs: args.data.refs ?? null,
      }),
    );

    const result = await service.sendConversationMessage(
      '1',
      '5',
      '看看这个任务',
      undefined,
      [{ type: 'task', id: '88' }],
    );
    expect(result.refs).toEqual([
      {
        type: 'task',
        id: '88',
        title: '写实验报告',
        projectName: '感知项目',
        deleted: false,
      },
    ]);
    const createCalls = tx.message.create.mock.calls as unknown as Array<
      [{ data: { refs?: unknown } }]
    >;
    expect(createCalls[0][0].data.refs).toEqual([{ type: 'task', id: '88' }]);
  });

  it('引用的任务不存在 → 400', async () => {
    const { service, prisma, tx } = createService();
    primeSend(prisma, tx);
    prisma.task.findFirst.mockResolvedValue(null);

    await expect(
      service.sendConversationMessage('1', '5', '引用任务', undefined, [
        { type: 'task', id: '88' },
      ]),
    ).rejects.toMatchObject({ code: 400, message: '引用的任务不存在' });
  });

  it('引用跨组的任务 → 403（无权）', async () => {
    const { service, prisma, tx } = createService();
    primeSend(prisma, tx);
    prisma.task.findFirst.mockResolvedValue({
      id: 88n,
      project: { teamId: 9n },
    });

    await expect(
      service.sendConversationMessage('1', '5', '引用任务', undefined, [
        { type: 'task', id: '88' },
      ]),
    ).rejects.toMatchObject({ code: 403, message: '无权引用该任务的成员' });
  });

  it('任务引用能下发标题与项目名；任务被删 → 灰条提示', async () => {
    const { service, prisma } = createService();
    prisma.message.findMany.mockResolvedValue([
      {
        id: 602n,
        conversationId: 5n,
        senderId: 1n,
        content: '引用任务',
        msgType: 'text',
        createdAt: new Date('2026-12-04T05:00:00Z'),
        sender: { username: 'zhangsan', nickname: '张三' },
        refs: [{ type: 'task', id: '88' }],
      },
    ]);
    prisma.task.findMany.mockResolvedValue([
      { id: 88n, title: '写实验报告', project: { name: '感知项目' } },
    ]);
    let result = await service.listMessages(5n, 50);
    expect(result[0].refs).toEqual([
      {
        type: 'task',
        id: '88',
        title: '写实验报告',
        projectName: '感知项目',
        deleted: false,
      },
    ]);

    prisma.task.findMany.mockResolvedValue([]);
    result = await service.listMessages(5n, 50);
    expect(result[0].refs[0]).toMatchObject({ deleted: true, title: '' });
  });
});
