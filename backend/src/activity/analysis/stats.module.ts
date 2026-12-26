import { Module } from '@nestjs/common';
import { StatsController } from './stats.controller';
import { FootprintController } from './footprint.controller';
import { StatsService } from './stats.service';

@Module({
  controllers: [StatsController, FootprintController],
  providers: [StatsService],
  exports: [StatsService],
})
export class StatsModule {}
