import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  APPROVAL_DECISIONS,
  APPROVAL_TEXT_MAX,
  type ApprovalDecision,
} from '../approval.constants';
import { Trim } from '../../community/dto/transform';

/**
 * 审批结论入参。
 * 「驳回时 comment 必填」是带条件的规则，与组队帖「至少传一个字段」同样放在 service 层校验，
 * 这里只管形态（字符串、长度）。
 */
export class DecideApprovalDto {
  @ApiProperty({
    description: '审批结论：approved 通过 / rejected 驳回',
    enum: APPROVAL_DECISIONS,
    example: 'approved',
  })
  @IsIn([...APPROVAL_DECISIONS], { message: '审批结论取值非法' })
  decision!: ApprovalDecision;

  @ApiPropertyOptional({
    description: `审批意见：通过时选填，驳回时必填（即驳回理由）；最长 ${APPROVAL_TEXT_MAX} 个字符`,
    example: '开题材料齐全，同意立项',
  })
  @IsOptional()
  @Trim()
  @IsString({ message: '审批意见需为字符串' })
  @MaxLength(APPROVAL_TEXT_MAX, {
    message: `审批意见最长 ${APPROVAL_TEXT_MAX} 个字符`,
  })
  comment?: string;
}
