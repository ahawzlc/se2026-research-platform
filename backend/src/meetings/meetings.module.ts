import { Module } from '@nestjs/common';
import { MeetingsController } from './meetings.controller';
import { MeetingsService } from './meetings.service';
import { MeetingSummaryService } from './meeting-summary.service';
import { MeetingReminderService } from './meeting-reminder.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { AiModule } from '../ai/ai.module';
import { TasksModule } from '../tasks/tasks.module';

/**
 * 会议模块（任务卡 C-2）；PrismaService / ActivityService 为全局模块。
 *
 * 卡 M-1+（线③）：新增 MeetingSummaryService——会议纪要 + AI 自动总结。
 * 依赖 AiModule（DeepSeek 客户端）与 TasksModule（待办转看板任务）。
 */
@Module({
  imports: [NotificationsModule, AiModule, TasksModule],
  controllers: [MeetingsController],
  providers: [MeetingsService, MeetingSummaryService, MeetingReminderService],
  exports: [MeetingReminderService, MeetingSummaryService],
})
export class MeetingsModule {}
