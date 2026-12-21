import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/** 成果审批状态（卡 A-3）：none 从未提交 / pending 待审核 / approved 已通过 / rejected 已驳回 */
export const ACHIEVEMENT_APPROVAL_STATUSES = [
  'none',
  'pending',
  'approved',
  'rejected',
] as const;

/** 成果列表查询参数（分页约定见 docs/01 第四节） */
export class ListAchievementsQueryDto {
  @ApiPropertyOptional({ description: '页码，从 1 开始', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page 需为整数' })
  @Min(1, { message: 'page 最小为 1' })
  page?: number = 1;

  @ApiPropertyOptional({ description: '每页条数，上限 100', default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'size 需为整数' })
  @Min(1, { message: 'size 最小为 1' })
  @Max(100, { message: 'size 最大为 100' })
  size?: number = 10;

  @ApiPropertyOptional({ description: '按项目过滤' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({
    description: '按审批状态筛选；不传返回全部',
    enum: ACHIEVEMENT_APPROVAL_STATUSES,
  })
  @IsOptional()
  @IsIn(ACHIEVEMENT_APPROVAL_STATUSES, { message: 'approvalStatus 取值非法' })
  approvalStatus?: (typeof ACHIEVEMENT_APPROVAL_STATUSES)[number];

  @ApiPropertyOptional({ description: '按成果名称模糊匹配' })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'keyword 最长 100 个字符' })
  keyword?: string;
}
