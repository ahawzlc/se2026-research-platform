import { Module } from '@nestjs/common';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * 审批模块（线②，卡 A-1）。
 * PrismaService 为全局模块，无需显式导入。
 * 提交与审批都要在同一事务里写通知：复用 notifications 的服务（pushInTransaction）。
 * 导出 ApprovalsService：卡 A-2 / A-3 的项目、成果模块创建对象时经 createInTransaction 建审批单。
 */
@Module({
  imports: [NotificationsModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
