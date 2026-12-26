import { Module } from '@nestjs/common';
import { forwardRef } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { StatsModule } from '../activity/analysis/stats.module';

/** 个人主页模块（线③ 卡 E-3；PrismaService 为全局模块，无需显式导入） */
@Module({
  imports: [forwardRef(() => StatsModule)],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
