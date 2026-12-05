import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApprovalsService } from './approvals.service';
import { CreateApprovalDto } from './dto/create-approval.dto';
import { DecideApprovalDto } from './dto/decide-approval.dto';
import { ListApprovalsQueryDto } from './dto/list-approvals.query';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../common/decorators/current-user.decorator';

@ApiTags('审批中心')
@ApiBearerAuth('bearer')
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  @ApiOperation({
    summary:
      '审批列表（分页；box=inbox 指定给我审批的（默认）/ outbox 我发起的；status 逗号分隔筛选）',
  })
  list(
    @CurrentUser() user: CurrentUserPayload,
    @Query() query: ListApprovalsQueryDto,
  ) {
    return this.approvals.list(user.userId, query);
  }

  @Post()
  @ApiOperation({
    summary:
      '提交审批（被审批对象须为 none / rejected；指定审批人须为该课题组组长或管理员）',
  })
  submit(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateApprovalDto,
  ) {
    return this.approvals.submit(user.userId, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: '审批单详情（仅该单所属课题组成员可见，他组 404）' })
  detail(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    return this.approvals.detail(user.userId, id);
  }

  @Put(':id/decide')
  @ApiOperation({
    summary:
      '审批：通过（意见选填）或驳回（理由必填）；仅指定审批人且须仍为组长或管理员，重复审批 409',
  })
  decide(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: DecideApprovalDto,
  ) {
    return this.approvals.decide(user.userId, id, dto);
  }
}
