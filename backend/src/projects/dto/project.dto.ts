import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PROJECT_STATUSES, type ProjectStatus } from './project-query.dto';

/** 与其他 id 入参同一形态：1-19 位数字字符串（BIGINT UNSIGNED 范围内） */
const ID_PATTERN = /^\d{1,19}$/;

/** 创建项目入参 */
export class CreateProjectDto {
  @ApiProperty({ description: '项目名称：1-100 个字符' })
  @IsString()
  @IsNotEmpty({ message: '项目名称不能为空' })
  @MaxLength(100, { message: '项目名称最长 100 个字符' })
  name!: string;

  @ApiPropertyOptional({ description: '项目简介（可选）' })
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: '简介最长 500 个字符' })
  description?: string;

  @ApiPropertyOptional({
    description: '所属课题组 id；不传则取当前用户的第一个课题组',
  })
  @IsOptional()
  @IsString()
  teamId?: string;

  @ApiPropertyOptional({
    description: '项目状态',
    enum: PROJECT_STATUSES,
    default: 'planning',
  })
  @IsOptional()
  @IsIn(PROJECT_STATUSES, { message: 'status 取值非法' })
  status?: ProjectStatus;

  @ApiPropertyOptional({ description: '开始日期 yyyy-MM-dd' })
  @IsOptional()
  @IsDateString({}, { message: 'startDate 需为 yyyy-MM-dd 格式的日期' })
  startDate?: string;

  @ApiPropertyOptional({ description: '结束日期 yyyy-MM-dd' })
  @IsOptional()
  @IsDateString({}, { message: 'endDate 需为 yyyy-MM-dd 格式的日期' })
  endDate?: string;

  @ApiPropertyOptional({
    description:
      '是否同时提交立项审批（卡 A-2）；默认不提交，与历史行为一致。提交时项目以 pending 落库并与审批单同事务创建',
  })
  @IsOptional()
  @IsBoolean({ message: 'submitApproval 需为布尔值' })
  submitApproval?: boolean;

  @ApiPropertyOptional({
    description:
      '审批人 id（submitApproval 为 true 时必填；须为该课题组组长或管理员，且不是申请人本人）',
  })
  @IsOptional()
  @IsString()
  @Matches(ID_PATTERN, { message: 'approverId 需为合法 id' })
  approverId?: string;
}

/** 更新项目入参；全部字段可选，未传的字段保持不变 */
export class UpdateProjectDto {
  @ApiPropertyOptional({ description: '项目名称' })
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: '项目名称不能为空' })
  @MaxLength(100, { message: '项目名称最长 100 个字符' })
  name?: string;

  @ApiPropertyOptional({ description: '项目简介' })
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: '简介最长 500 个字符' })
  description?: string;

  @ApiPropertyOptional({ description: '项目状态', enum: PROJECT_STATUSES })
  @IsOptional()
  @IsIn(PROJECT_STATUSES, { message: 'status 取值非法' })
  status?: ProjectStatus;

  @ApiPropertyOptional({ description: '开始日期 yyyy-MM-dd' })
  @IsOptional()
  @IsDateString({}, { message: 'startDate 需为 yyyy-MM-dd 格式的日期' })
  startDate?: string;

  @ApiPropertyOptional({ description: '结束日期 yyyy-MM-dd' })
  @IsOptional()
  @IsDateString({}, { message: 'endDate 需为 yyyy-MM-dd 格式的日期' })
  endDate?: string;
}
