import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ConversationsService } from './conversations.service';
import {
  CreateGroupConversationDto,
  CreateMeetingConversationDto,
  CreatePrivateConversationDto,
  ListMessagesQueryDto,
  OpenPrivateConversationByUidDto,
  SendMessageDto,
} from './dto/conversation.dto';
import { ListConversationsQueryDto } from './dto/conversation-query.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';

@ApiTags('协作沟通')
@ApiBearerAuth('bearer')
@Controller('conversations')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get()
  @ApiOperation({ summary: '会话列表（含未读数，按最近活动倒序）' })
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: ListConversationsQueryDto,
  ) {
    return this.conversations.listConversations(user.userId, query);
  }

  @Post('group')
  @ApiOperation({ summary: '创建/获取项目讨论区（一个项目一个群组会话）' })
  ensureGroup(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateGroupConversationDto,
  ) {
    return this.conversations.ensureGroupConversation(user.userId, dto);
  }

  @Post('meeting')
  @ApiOperation({
    summary: '创建/获取会议讨论区（线③ 卡 F-1；会议已结束后讨论区只读）',
  })
  ensureMeeting(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateMeetingConversationDto,
  ) {
    return this.conversations.ensureMeetingConversation(user.userId, dto);
  }

  @Get('meeting/:id/readonly')
  @ApiOperation({
    summary:
      '会议讨论区是否只读（线③ 卡 F-1；会议已结束或已删除 → true，前端据此禁用输入框）',
  })
  async meetingReadOnly(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    const result = await this.conversations.isMeetingDiscussionReadOnly(
      user.userId,
      id,
    );
    return result;
  }

  @Post('private')
  @ApiOperation({ summary: '创建/获取私信会话（双方必须在同一课题组）' })
  ensurePrivate(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreatePrivateConversationDto,
  ) {
    return this.conversations.ensurePrivateConversation(user.userId, dto);
  }

  @Get('unread')
  @ApiOperation({
    summary: '未读消息汇总（前端 30s 轮询；消息零埋点，不计入参与度）',
  })
  unread(@CurrentUser() user: CurrentUserPayload) {
    return this.conversations.listUnread(user.userId);
  }

  @Get('chat/candidates')
  @ApiOperation({
    summary:
      '私信候选列表（Issue #68 C-1 /chat 左栏「同组成员」；按课题组分组，同一人可出现在多个组）',
  })
  chatCandidates(@CurrentUser() user: CurrentUserPayload) {
    return this.conversations.listChatCandidates(user.userId);
  }

  @Get('refs/search')
  @ApiOperation({
    summary:
      '引用目标检索（Issue #70 C-2；项目 / 成果 / 文献，只返回当前用户可见的）',
  })
  searchRefs(
    @CurrentUser() user: CurrentUserPayload,
    @Query('keyword') keyword?: string,
    @Query('type') type?: string,
  ) {
    return this.conversations.searchMessageRefs(user.userId, keyword, type);
  }

  @Post('private-with')
  @ApiOperation({
    summary:
      '按 UID 打开/创建与某用户的私信会话（好友页「发私信」入口，线③ 卡 E-3）',
  })
  openPrivateByUid(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: OpenPrivateConversationByUidDto,
  ) {
    return this.conversations.openPrivateConversationByUid(
      user.userId,
      dto.uid,
    );
  }

  @Get(':id')
  @ApiOperation({ summary: '会话详情（含未读数）' })
  detail(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.conversations.detailConversation(user.userId, id);
  }

  @Get(':id/messages')
  @ApiOperation({ summary: '会话消息列表（按时间正序）' })
  listMessages(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Query() query: ListMessagesQueryDto,
  ) {
    return this.conversations.listConversationMessages(
      user.userId,
      id,
      query.limit,
    );
  }

  @Post(':id/messages')
  @ApiOperation({
    summary:
      '发送消息（零埋点；消息不计入参与度；带 fileId 时为文件消息，线③ 收尾；带 refType/refId 时为引用消息，Issue #70）',
  })
  send(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.conversations.sendConversationMessage(
      user.userId,
      id,
      dto.content,
      dto.fileId,
      dto.refType,
      dto.refId,
    );
  }

  @Post(':id/read')
  @ApiOperation({ summary: '标记会话已读（推进 lastReadAt）' })
  async markRead(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    await this.conversations.markRead(user.userId, id);
    return { ok: true };
  }
}
