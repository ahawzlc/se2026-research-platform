import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { TeamsService } from './teams.service';
import { CreateTeamDto } from './dto/create-team.dto';
import { JoinTeamDto } from './dto/join-team.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';
import { TransferOwnerDto } from './dto/transfer-owner.dto';
import { ListMembersQueryDto } from './dto/list-members.query';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';

@ApiTags('课题组')
@Controller('teams')
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @Post()
  @ApiOperation({ summary: '创建课题组（当前用户成为组长，返回邀请码）' })
  create(@CurrentUser() user: CurrentUserPayload, @Body() dto: CreateTeamDto) {
    return this.teams.createTeam(user.userId, dto);
  }

  @Post('join')
  @ApiOperation({ summary: '凭邀请码加入课题组' })
  join(@CurrentUser() user: CurrentUserPayload, @Body() dto: JoinTeamDto) {
    return this.teams.join(user.userId, dto);
  }

  @Get('my')
  @ApiOperation({
    summary: '当前用户加入的课题组列表（含本人角色与有效成员数）',
  })
  my(@CurrentUser() user: CurrentUserPayload) {
    return this.teams.myTeams(user.userId);
  }

  @Get(':id/members')
  @ApiOperation({ summary: '课题组成员列表（分页，仅本组成员可看）' })
  members(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Query() query: ListMembersQueryDto,
  ) {
    return this.teams.listMembers(id, user.userId, query);
  }

  @Get(':id/invite-code')
  @ApiOperation({ summary: '查看课题组邀请码（仅组长；可随时重看）' })
  inviteCode(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.teams.getInviteCode(id, user.userId);
  }

  @Put(':id/members/:userId/role')
  @ApiOperation({ summary: '修改成员角色（仅组长可操作）' })
  updateRole(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.teams.updateMemberRole(id, user.userId, userId, dto);
  }

  @Post(':id/leave')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '退出课题组（组长多人时需先转让；仅剩组长本人时退出并解散）',
  })
  leave(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.teams.leaveTeam(id, user.userId);
  }

  @Put(':id/owner')
  @ApiOperation({
    summary: '转让组长身份（仅组长可操作；原组长降为管理员）',
  })
  transferOwner(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: TransferOwnerDto,
  ) {
    return this.teams.transferOwner(id, user.userId, dto);
  }

  @Delete(':id/members/:userId')
  @ApiOperation({ summary: '移除课题组成员（仅组长可操作）' })
  removeMember(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.teams.removeMember(id, user.userId, userId);
  }
}
