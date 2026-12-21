import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { MeetingsService } from './meetings.service';
import { MeetingSummaryService } from './meeting-summary.service';
import {
  CreateMeetingDto,
  SaveMinutesDto,
  UpdateMeetingDto,
  UploadMeetingMaterialDto,
} from './dto/meeting.dto';
import { ListMeetingsQueryDto } from './dto/meeting-query.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';

@ApiTags('会议')
@ApiBearerAuth('bearer')
@Controller('meetings')
export class MeetingsController {
  constructor(
    private readonly meetings: MeetingsService,
    private readonly summary: MeetingSummaryService,
  ) {}

  @Post()
  @ApiOperation({
    summary:
      '创建会议（写 meeting_create 与每个参会人的 meeting_attend；会议必须挂在项目下）',
  })
  create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateMeetingDto,
  ) {
    return this.meetings.create(user.userId, dto);
  }

  @Get()
  @ApiOperation({
    summary:
      '会议列表（分页；可按项目过滤；from/to 按北京时间自然日限定 heldAt，order=asc 正序，默认倒序）',
  })
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: ListMeetingsQueryDto,
  ) {
    return this.meetings.list(user.userId, query);
  }

  @Get(':id')
  @ApiOperation({ summary: '会议详情（含参会人列表）' })
  detail(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.meetings.detail(user.userId, id);
  }

  @Put(':id')
  @ApiOperation({
    summary:
      '更新会议（基本信息 + 参会人全量替换；参会人变化会同步 meeting_attend 埋点）',
  })
  update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateMeetingDto,
  ) {
    return this.meetings.update(user.userId, id, dto);
  }

  @Post(':id/end')
  @ApiOperation({ summary: '提前结束会议；重复请求幂等' })
  end(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.meetings.end(user.userId, id);
  }

  @Delete(':id')
  @ApiOperation({ summary: '删除会议（逻辑删除；不撤销历史埋点）' })
  remove(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.meetings.remove(user.userId, id);
  }

  // ---------------------------------------------------------------- 纪要（卡 M-1+，线③）

  @Get(':id/minutes')
  @ApiOperation({
    summary: '会议纪要（结构化：主题 / 结论 / 待办；含 AI 是否可用）',
  })
  minutes(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.summary.get(user.userId, id);
  }

  @Put(':id/minutes')
  @ApiOperation({ summary: '人工填写 / 编辑会议纪要' })
  saveMinutes(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: SaveMinutesDto,
  ) {
    return this.summary.saveManual(user.userId, id, dto.minutes);
  }

  @Post(':id/minutes/summarize')
  @ApiOperation({
    summary:
      'AI 自动总结会议纪要（DeepSeek；失败时写 summary_error，不抛 500）',
  })
  summarize(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.summary.summarize(user.userId, id);
  }

  @Post(':id/minutes/upload')
  @ApiOperation({
    summary:
      '上传会议材料（文档 / 音频）并总结；音频的 ASR 接口暂留（已存文件，不假装能转写）',
  })
  uploadMaterial(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UploadMeetingMaterialDto,
  ) {
    return this.summary.uploadMaterial(user.userId, id, dto.fileId);
  }

  @Post(':id/minutes/todos-to-tasks')
  @ApiOperation({
    summary: '一键把纪要里的待办转成看板任务（同名任务跳过，不重复建）',
  })
  todosToTasks(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    return this.summary.todosToTasks(user.userId, id);
  }
}
