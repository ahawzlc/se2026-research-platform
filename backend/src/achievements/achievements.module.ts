import { Module } from '@nestjs/common';
import { AchievementsController } from './achievements.controller';
import { AchievementsService } from './achievements.service';
// 「创建成果即提交审批」要调审批服务的同事务接缝（卡 A-3）
import { ApprovalsModule } from '../approvals/approvals.module';

/** 成果模块（任务卡 C-3；上报审批接缝见卡 A-3）；PrismaService / ActivityService 为全局模块 */
@Module({
  imports: [ApprovalsModule],
  controllers: [AchievementsController],
  providers: [AchievementsService],
})
export class AchievementsModule {}
