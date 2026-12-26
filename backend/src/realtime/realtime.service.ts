import { Injectable, Logger } from '@nestjs/common';
import type { Server } from 'socket.io';
import type { RtEvent } from './realtime.events';

/**
 * 统一实时推送服务（卡 W-1，线①）。
 *
 * 业务模块只依赖本服务，不直接触碰 Socket.IO：
 *   - emitToUser：推给某用户的全部在线连接（个人房间，握手即加入）；
 *   - emitToConversation：推给某个会话房间（成员在客户端 join 时经成员校验）。
 *
 * Gateway 尚未 attach（如单元测试 / 网关重启间隙）时静默跳过——
 * 实时推送是「尽力而为」的增强通道，REST 仍是数据权威来源。
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private server: Server | null = null;

  /** 由 Gateway 在服务器就绪时注入（避免 service ↔ gateway 循环依赖） */
  attach(server: Server): void {
    this.server = server;
  }

  emitToUser(userId: bigint | string, event: RtEvent, payload: unknown): void {
    this.safeEmit(`user:${userId.toString()}`, event, payload);
  }

  emitToConversation(
    conversationId: bigint | string,
    event: RtEvent,
    payload: unknown,
  ): void {
    this.safeEmit(`conv:${conversationId.toString()}`, event, payload);
  }

  private safeEmit(room: string, event: RtEvent, payload: unknown): void {
    if (!this.server) {
      return;
    }
    try {
      this.server.to(room).emit(event, payload);
    } catch (error) {
      // 推送失败只记日志，绝不影响业务主流程
      this.logger.warn(
        `实时推送失败 room=${room} event=${event}: ${String(error)}`,
      );
    }
  }
}
