import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { StatsService } from './stats.service';
import { FootprintQuery } from './stats.query';

/** 个人协作足迹（docs/01 §七、docs/03 §十一）：只需登录，不需要课题组身份。 */
@ApiTags('参与度分析')
@ApiBearerAuth('bearer')
@Controller('stats/footprint')
export class FootprintController {
  constructor(private readonly stats: StatsService) {}

  @Get()
  @ApiOperation({ summary: '个人协作足迹（按日）' })
  footprint(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: FootprintQuery,
  ) {
    return this.stats.footprint(user.userId, query.days);
  }
}
