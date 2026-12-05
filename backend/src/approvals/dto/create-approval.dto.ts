import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  APPROVAL_TEXT_MAX,
  APPROVAL_TYPES,
  type ApprovalType,
} from '../approval.constants';
// 首尾去空白：复用组队广场 DTO 的同款转换器，避免「全是空格的申请说明」绕过必填判断
import { Trim } from '../../community/dto/transform';

/**
 * id 形态：纯数字、不超过 19 位（恒在 BIGINT 范围内，是否存在于库中由 service 判断）。
 * 不设上限的话，超出 BIGINT 的数字串会在 Prisma 序列化时抛错变成 500。
 */
const ID_PATTERN = /^\d{1,19}$/;

/** 提交审批入参（校验口径见 docs/01「审批中心」） */
export class CreateApprovalDto {
  @ApiProperty({
    description:
      '审批类型：project_founding 项目立项审批 / achievement_report 成果上报审批',
    enum: APPROVAL_TYPES,
    example: 'project_founding',
  })
  @IsIn([...APPROVAL_TYPES], { message: '审批类型取值非法' })
  type!: ApprovalType;

  @ApiProperty({
    description: '被审批对象 id（项目 id 或成果 id，按 type 决定）',
    example: '12',
  })
  @IsString({ message: 'refId 需为字符串' })
  @Matches(ID_PATTERN, { message: 'refId 需为合法 id' })
  refId!: string;

  @ApiProperty({
    description:
      '指定审批人 userId：须为该课题组的组长或管理员，且不能是申请人本人',
    example: '5',
  })
  @IsString({ message: 'approverId 需为字符串' })
  @Matches(ID_PATTERN, { message: 'approverId 需为合法 id' })
  approverId!: string;

  @ApiPropertyOptional({
    description: `申请说明（纯文本），最长 ${APPROVAL_TEXT_MAX} 个字符`,
    example: '开题材料已补齐，请老师审阅',
  })
  @IsOptional()
  @Trim()
  @IsString({ message: '申请说明需为字符串' })
  @MaxLength(APPROVAL_TEXT_MAX, {
    message: `申请说明最长 ${APPROVAL_TEXT_MAX} 个字符`,
  })
  note?: string;
}
