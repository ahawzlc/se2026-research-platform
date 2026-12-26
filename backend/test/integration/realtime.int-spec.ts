/**
 * 实时通道真库集成测试（卡 W-1，线①）。
 *
 * 用 socket.io-client 直连真实 Nest 应用（app.listen(0) 随机端口）验证：
 *   - 坏 token / 缺 token 的握手被拒（connect_error）；
 *   - 合法 token 连接后即收个人房间事件：NotificationsService.push → notification:new；
 *   - conversation:join 回查 conversation_member：成员 ok、非成员 error、软删成员 error；
 *   - conversation:leave 正常返回。
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { NotificationsService } from '../../src/notifications/notifications.service';
import {
  createIntegrationApp,
  envelope,
  maybe,
  registerUser,
  RUN,
} from './setup';

const PREFIX = `ws_${RUN}`;

maybe('实时通道（卡 W-1）真库集成', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let notifications: NotificationsService;
  let baseUrl = '';

  let alice: { token: string; userId: string };
  let bob: { token: string; userId: string };
  let carol: { token: string; userId: string };
  let conversationId = '';

  const clients: Socket[] = [];

  function connect(token?: string): Socket {
    const socket = io(baseUrl, {
      transports: ['websocket'],
      auth: token ? { token } : {},
      reconnection: false,
      timeout: 5000,
    });
    clients.push(socket);
    return socket;
  }

  function connectResult(socket: Socket): Promise<string> {
    return new Promise((resolve) => {
      socket.on('connect', () => resolve('connected'));
      socket.on('connect_error', (err: Error) => resolve(err.message));
    });
  }

  /**
   * 鉴权失败的语义：客户端可能先收到 connect（引擎层握手成功），
   * 随后被网关立即断开——两种时序都算「被拒」。
   */
  function rejectionResult(socket: Socket): Promise<'rejected' | 'stayed'> {
    return new Promise((resolve) => {
      socket.on('connect_error', () => resolve('rejected'));
      socket.on('connect', () => {
        socket.on('disconnect', () => resolve('rejected'));
        setTimeout(() => resolve('stayed'), 1500);
      });
    });
  }

  beforeAll(async () => {
    app = await createIntegrationApp();
    await app.listen(0);
    const httpServer = app.getHttpServer() as unknown as import('http').Server;
    const address = httpServer.address() as { port: number };
    baseUrl = `http://127.0.0.1:${address.port}`;
    prisma = app.get(PrismaService);
    notifications = app.get(NotificationsService);

    alice = await registerUser(app, `${PREFIX}_alice`);
    bob = await registerUser(app, `${PREFIX}_bob`);
    carol = await registerUser(app, `${PREFIX}_carol`);

    // alice 与 bob 建一条私信会话（走真实 API：按 UID 打开）
    const aliceUid = await prisma.user.findUnique({
      where: { id: BigInt(alice.userId) },
      select: { publicUid: true },
    });
    const conv = await request(app.getHttpServer())
      .post('/api/v1/conversations/private-with')
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ uid: aliceUid!.publicUid })
      .expect(201);
    conversationId = envelope<{ id: string }>(conv).data!.id;
  }, 60000);

  afterAll(async () => {
    for (const socket of clients) {
      socket.disconnect();
    }
    if (prisma) {
      const users = await prisma.user.findMany({
        where: { username: { startsWith: `${PREFIX}_` } },
        select: { id: true },
      });
      const userIds = users.map((u) => u.id);
      if (userIds.length > 0) {
        if (conversationId) {
          await prisma.message.deleteMany({
            where: { conversationId: BigInt(conversationId) },
          });
          await prisma.conversationMember.deleteMany({
            where: { conversationId: BigInt(conversationId) },
          });
          await prisma.conversation.deleteMany({
            where: { id: BigInt(conversationId) },
          });
        }
        // 本套件 push 的通知行有 user 外键，先清再删用户
        await prisma.notification.deleteMany({
          where: { userId: { in: userIds } },
        });
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    }
    await app.close();
  });

  it('缺 token / 坏 token 的握手被拒绝', async () => {
    expect(await rejectionResult(connect(undefined))).toBe('rejected');
    expect(await rejectionResult(connect('not-a-jwt'))).toBe('rejected');
  });

  it('合法 token 连接成功，且 push 通知实时送达个人房间', async () => {
    const socket = connect(alice.token);
    expect(await connectResult(socket)).toBe('connected');

    const received = new Promise<Record<string, unknown>>((resolve) => {
      socket.on('notification:new', (payload: Record<string, unknown>) =>
        resolve(payload),
      );
    });
    const item = await notifications.push({
      toUserId: alice.userId,
      type: 'friend_request',
      title: '集成测试：实时通知',
    });
    const payload = await received;
    expect(payload).toMatchObject({ id: item.id, title: '集成测试：实时通知' });
  });

  it('conversation:join 成员 ok、非成员被拒', async () => {
    const member = connect(alice.token);
    await connectResult(member);
    const joinOk = new Promise<unknown>((resolve) =>
      member.emit('conversation:join', { conversationId }, resolve),
    );
    expect(await joinOk).toEqual({ ok: true });

    const outsider = connect(carol.token);
    await connectResult(outsider);
    const joinDenied = new Promise<unknown>((resolve) =>
      outsider.emit('conversation:join', { conversationId }, resolve),
    );
    expect(await joinDenied).toEqual({ ok: false, error: '不是该会话的成员' });
  });

  it('软删成员身份后加入被拒（红线 5/9：回查 deleted=0）', async () => {
    const before = await prisma.conversationMember.findFirst({
      where: {
        conversationId: BigInt(conversationId),
        userId: BigInt(bob.userId),
        deleted: 0,
      },
    });
    expect(before).not.toBeNull();
    await prisma.conversationMember.update({
      where: { id: before!.id },
      data: { deleted: 1 },
    });

    const socket = connect(bob.token);
    await connectResult(socket);
    const ack = new Promise<unknown>((resolve) =>
      socket.emit('conversation:join', { conversationId }, resolve),
    );
    expect(await ack).toEqual({ ok: false, error: '不是该会话的成员' });

    await prisma.conversationMember.update({
      where: { id: before!.id },
      data: { deleted: 0 },
    });
  });

  it('conversation:leave 正常 ack', async () => {
    const socket = connect(alice.token);
    await connectResult(socket);
    const ack = new Promise<unknown>((resolve) =>
      socket.emit('conversation:leave', { conversationId }, resolve),
    );
    expect(await ack).toEqual({ ok: true });
  });
});
