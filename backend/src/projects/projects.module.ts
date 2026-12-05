import { Module } from '@nestjs/common';
import {
  MilestonesController,
  ProjectsController,
} from './projects.controller';
import { ProjectsService } from './projects.service';
import { MilestonesService } from './milestones.service';
// 「创建项目即提交审批」要调审批服务的同事务接缝（卡 A-2）
import { ApprovalsModule } from '../approvals/approvals.module';

/** 项目与里程碑模块（任务卡 B-1；立项审批接缝见卡 A-2） */
@Module({
  imports: [ApprovalsModule],
  controllers: [ProjectsController, MilestonesController],
  providers: [ProjectsService, MilestonesService],
})
export class ProjectsModule {}
