import { Module } from '@nestjs/common';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { TaskCommentsService } from './task-comments.service';
import { ConversationsModule } from '../conversations/conversations.module';

/**
 * 任务与任务评论模块（任务卡 B-2、B-3）。
 *
 * 导出 TasksService：卡 M-1+（线③）的会议纪要「待办转看板任务」要直接建任务，
 * 走 TasksService.create 才能复用它的「负责人必须是项目成员」校验。
 */
@Module({
  imports: [ConversationsModule],
  controllers: [TasksController],
  providers: [TasksService, TaskCommentsService],
  exports: [TasksService],
})
export class TasksModule {}
