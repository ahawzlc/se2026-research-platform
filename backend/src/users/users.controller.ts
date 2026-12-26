import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { UpdateUserProfileDto } from './dto/update-user-profile.dto';
import { UpdateProfileTagsDto } from './dto/update-profile-tags.dto';
import { FindUserByUidDto } from './dto/find-user-by-uid.dto';
import { PortraitDayQueryDto } from './dto/portrait-day-query.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';

@ApiTags('个人主页')
@ApiBearerAuth('bearer')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  @ApiOperation({
    summary: '我的主页（昵称/头像/简介/UID/可见范围，含我与自己的关系）',
  })
  me(@CurrentUser() user: CurrentUserPayload) {
    return this.users.myProfile(user.userId);
  }

  @Put('me')
  @ApiOperation({
    summary: '更新我的主页资料（昵称/头像/简介/可见范围；UID 与用户名不可改）',
  })
  updateMe(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: UpdateUserProfileDto,
  ) {
    return this.users.updateMyProfile(user.userId, dto);
  }

  @Get('by-uid')
  @ApiOperation({
    summary: '按 UID 查询用户（好友页"通过 UID 添加好友"用）',
  })
  byUid(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: FindUserByUidDto,
  ) {
    return this.users.profileByUid(user.userId, query.uid);
  }

  @Get('me/profile-tag-candidates')
  @ApiOperation({
    summary: '个人画像标签候选（我的文献标签 + 已勾选 + 默认值）',
  })
  profileTagCandidates(@CurrentUser() user: CurrentUserPayload) {
    return this.users.getProfileTagCandidates(user.userId);
  }

  @Put('me/profile-tags')
  @ApiOperation({ summary: '保存个人画像展示标签（全量覆盖，幂等）' })
  updateProfileTags(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: UpdateProfileTagsDto,
  ) {
    return this.users.updateProfileTags(user.userId, dto.tags);
  }

  @Get(':id')
  @ApiOperation({
    summary: '查看他人主页（可见范围由对方设置决定：public/friends/private）',
  })
  detail(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.users.profileById(user.userId, id);
  }

  @Get(':id/profile-sections')
  @ApiOperation({
    summary:
      '个人主页内容板块（课题组/成果/参与足迹/画像；本人全量+开关设置，他人按开关与画像可见度裁剪）',
  })
  profileSections(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    return this.users.getProfileSections(user.userId, id);
  }

  @Get(':id/profile-portrait/day')
  @ApiOperation({
    summary:
      '画像热力图某一天的明细（类型+摘要+项目名；他人按画像三档可见度裁剪）',
  })
  portraitDay(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Query() query: PortraitDayQueryDto,
  ) {
    return this.users.getProfilePortraitDay(user.userId, id, query.date);
  }
}
