import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from './realtime.service';

/** 握手 JWT 载荷（与 AuthService 同构：sub 为用户主键字符串） */
interface HandshakePayload {
  sub: string;
}

/** 会话房间加入/离开的消息体 */
export interface ConversationRoomMessage {
  conversationId?: unknown;
}

/** 客户端 socket.data 上挂的鉴权信息（握手通过后写入） */
interface AuthenticatedSocketData {
  userId?: string;
}

/** 从 socket 上读取已鉴权的 userId（未鉴权返回 undefined） */
function socketUserId(client: Socket): string | undefined {
  const data = client.data as AuthenticatedSocketData | undefined;
  return typeof data?.userId === 'string' ? data.userId : undefined;
}

/**
 * 实时通道网关（卡 W-1，线①）。
 *
 * - **握手鉴权**：客户端在连接参数里带 `auth: { token }`（或 query `?token=`），
 *   校验失败的连接立即断开（客户端收到 connect_error，语义对齐 HTTP 401）；
 * - **房间模型**：鉴权通过自动加入个人房间 `user:<userId>`；
 *   会话房间 `conv:<conversationId>` 需客户端发 `conversation:join` 并回查
 *   conversation_member 成员身份（红线 9：权限判断回查数据库，不信前端）；
 * - **推送出口统一走 RealtimeService**，网关本身不承载业务逻辑；
 * - 与 HTTP 共用端口（Nginx `/socket.io/` 反代升级），不新增对外端口。
 */
@WebSocketGateway({ path: '/socket.io' })
export class RealtimeGateway {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  private readonly server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  afterInit(): void {
    this.realtime.attach(this.server);
    this.logger.log('实时通道就绪（/socket.io，与 HTTP 共用端口）');
  }

  private extractToken(client: Socket): string | null {
    const fromAuth = (client.handshake.auth as { token?: unknown } | undefined)
      ?.token;
    if (typeof fromAuth === 'string' && fromAuth.length > 0) {
      return fromAuth;
    }
    const fromQuery = (
      client.handshake.query as { token?: unknown } | undefined
    )?.token;
    if (typeof fromQuery === 'string' && fromQuery.length > 0) {
      return fromQuery;
    }
    return null;
  }

  async handleConnection(@ConnectedSocket() client: Socket): Promise<void> {
    try {
      const token = this.extractToken(client);
      if (!token) {
        throw new Error('缺少 token');
      }
      const payload = await this.jwt.verifyAsync<HandshakePayload>(token);
      if (!payload?.sub || !/^\d+$/.test(payload.sub)) {
        throw new Error('token 载荷非法');
      }
      (client.data as AuthenticatedSocketData).userId = payload.sub;
      await client.join(`user:${payload.sub}`);
      this.logger.log(`WS 已连接 user=${payload.sub}`);
    } catch {
      // 鉴权失败：断开连接（客户端收 connect_error，无需区分原因防探测）
      client.disconnect(true);
    }
  }

  handleDisconnect(@ConnectedSocket() client: Socket): void {
    const userId = socketUserId(client);
    if (userId !== undefined) {
      this.logger.log(`WS 已断开 user=${userId}`);
    }
  }

  /** 加入会话房间（成员校验在服务端回查；返回值即客户端 ack） */
  @SubscribeMessage('conversation:join')
  async handleConversationJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: ConversationRoomMessage,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const userId = socketUserId(client);
    if (userId === undefined) {
      return { ok: false, error: '连接未鉴权' };
    }
    const id =
      typeof body?.conversationId === 'string' ? body.conversationId : '';
    if (!/^\d+$/.test(id)) {
      return { ok: false, error: 'conversationId 非法' };
    }
    const member = await this.prisma.conversationMember.findFirst({
      where: {
        conversationId: BigInt(id),
        userId: BigInt(userId),
        deleted: 0,
      },
      select: { id: true },
    });
    if (!member) {
      return { ok: false, error: '不是该会话的成员' };
    }
    await client.join(`conv:${id}`);
    return { ok: true };
  }

  /** 离开会话房间（离开页面 / 切换会话时调用） */
  @SubscribeMessage('conversation:leave')
  handleConversationLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: ConversationRoomMessage,
  ): { ok: true } {
    const id =
      typeof body?.conversationId === 'string' ? body.conversationId : '';
    if (/^\d+$/.test(id)) {
      void client.leave(`conv:${id}`);
    }
    return { ok: true };
  }
}
