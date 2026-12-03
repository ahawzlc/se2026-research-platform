import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';
import { PrismaService } from '../prisma/prisma.service';
import { JwtService } from '@nestjs/jwt';

/** 事件常量直取（避免用例与实现字符串漂移） */
import { RT_EVENT } from './realtime.events';

type FakeSocket = {
  id: string;
  handshake: { auth?: { token?: unknown }; query?: { token?: unknown } };
  data: { userId?: string };
  join: jest.Mock;
  leave: jest.Mock;
  disconnect: jest.Mock;
};

function createSocket(handshake: FakeSocket['handshake']): FakeSocket {
  return {
    id: 'sock-1',
    handshake,
    data: {},
    join: jest.fn(),
    leave: jest.fn(),
    disconnect: jest.fn(),
  };
}

function createGateway() {
  const jwt = { verifyAsync: jest.fn() };
  const prisma = { conversationMember: { findFirst: jest.fn() } };
  const realtime = {
    attach: jest.fn(),
    emitToUser: jest.fn(),
    emitToConversation: jest.fn(),
  };
  const gateway = new RealtimeGateway(
    jwt as unknown as JwtService,
    prisma as unknown as PrismaService,
    realtime as unknown as RealtimeService,
  );
  return { gateway, jwt, prisma, realtime };
}

describe('RealtimeGateway 握手鉴权（卡 W-1）', () => {
  it('缺少 token：断开连接', async () => {
    const { gateway } = createGateway();
    const socket = createSocket({ auth: {} });
    await gateway.handleConnection(socket as never);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
    expect(socket.join).not.toHaveBeenCalled();
  });

  it('token 非法（verifyAsync 拒绝）：断开连接', async () => {
    const { gateway, jwt } = createGateway();
    jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));
    const socket = createSocket({ auth: { token: 'bad-token' } });
    await gateway.handleConnection(socket as never);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('载荷 sub 非数字：断开连接', async () => {
    const { gateway, jwt } = createGateway();
    jwt.verifyAsync.mockResolvedValue({ sub: 'not-a-number' });
    const socket = createSocket({ auth: { token: 't' } });
    await gateway.handleConnection(socket as never);
    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('合法 token：记录 userId 并加入个人房间 user:<id>（auth 与 query 两种带法都支持）', async () => {
    const { gateway, jwt } = createGateway();
    jwt.verifyAsync.mockResolvedValue({ sub: '42' });

    const fromAuth = createSocket({ auth: { token: 't' } });
    await gateway.handleConnection(fromAuth as never);
    expect(fromAuth.data.userId).toBe('42');
    expect(fromAuth.join).toHaveBeenCalledWith('user:42');
    expect(fromAuth.disconnect).not.toHaveBeenCalled();

    const fromQuery = createSocket({ query: { token: 't' } });
    await gateway.handleConnection(fromQuery as never);
    expect(fromQuery.join).toHaveBeenCalledWith('user:42');
  });
});

describe('RealtimeGateway 会话房间（红线 9：成员身份回查）', () => {
  it('是会话成员：加入 conv:<id> 并 ack ok', async () => {
    const { gateway, prisma } = createGateway();
    prisma.conversationMember.findFirst.mockResolvedValue({ id: 1n });
    const socket = createSocket({ auth: { token: 't' } });
    socket.data.userId = '42';

    const ack = await gateway.handleConversationJoin(socket as never, {
      conversationId: '7',
    });
    expect(prisma.conversationMember.findFirst).toHaveBeenCalledWith({
      where: { conversationId: 7n, userId: 42n, deleted: 0 },
      select: { id: true },
    });
    expect(ack).toEqual({ ok: true });
    expect(socket.join).toHaveBeenCalledWith('conv:7');
  });

  it('非成员：ack error 且不加入房间', async () => {
    const { gateway, prisma } = createGateway();
    prisma.conversationMember.findFirst.mockResolvedValue(null);
    const socket = createSocket({ auth: { token: 't' } });
    socket.data.userId = '42';

    const ack = await gateway.handleConversationJoin(socket as never, {
      conversationId: '7',
    });
    expect(ack).toEqual({ ok: false, error: '不是该会话的成员' });
    expect(socket.join).not.toHaveBeenCalled();
  });

  it('未鉴权连接或 conversationId 非法：ack error', async () => {
    const { gateway } = createGateway();
    const noAuth = createSocket({ auth: { token: 't' } });
    expect(
      await gateway.handleConversationJoin(noAuth as never, {
        conversationId: '7',
      }),
    ).toEqual({ ok: false, error: '连接未鉴权' });

    const badId = createSocket({ auth: { token: 't' } });
    badId.data.userId = '42';
    expect(
      await gateway.handleConversationJoin(badId as never, {
        conversationId: 'abc',
      }),
    ).toEqual({ ok: false, error: 'conversationId 非法' });
  });

  it('conversation:leave 离开房间', () => {
    const { gateway } = createGateway();
    const socket = createSocket({ auth: { token: 't' } });
    const ack = gateway.handleConversationLeave(socket as never, {
      conversationId: '7',
    });
    expect(ack).toEqual({ ok: true });
    expect(socket.leave).toHaveBeenCalledWith('conv:7');
  });
});

describe('RealtimeService（卡 W-1）', () => {
  it('未 attach 时静默跳过；attach 后按房间推送', () => {
    const service = new RealtimeService();
    expect(() =>
      service.emitToUser(1n, RT_EVENT.NOTIFICATION_NEW, { id: '1' }),
    ).not.toThrow();

    const to = { emit: jest.fn() };
    const server = { to: jest.fn(() => to) };
    service.attach(server as never);

    service.emitToUser('42', RT_EVENT.NOTIFICATION_NEW, { id: '1' });
    expect(server.to).toHaveBeenCalledWith('user:42');
    expect(to.emit).toHaveBeenCalledWith('notification:new', { id: '1' });

    service.emitToConversation(7n, RT_EVENT.MESSAGE_NEW, { id: '9' });
    expect(server.to).toHaveBeenCalledWith('conv:7');
    expect(to.emit).toHaveBeenCalledWith('message:new', { id: '9' });
  });

  it('推送抛错只记警告，不向调用方传播', () => {
    const service = new RealtimeService();
    service.attach({
      to: () => {
        throw new Error('boom');
      },
    } as never);
    expect(() =>
      service.emitToUser(1n, RT_EVENT.NOTIFICATION_NEW, {}),
    ).not.toThrow();
  });
});
