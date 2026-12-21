import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  APPROVAL_BOXES,
  APPROVAL_STATUSES,
  type ApprovalBox,
  type ApprovalStatus,
} from '../approval.constants';

/** 审批列表查询参数（分页约定见 docs/01 第四节：page 从 1 起，size 上限 100） */
export class ListApprovalsQueryDto {
  @ApiPropertyOptional({
    description: '箱子：inbox 指定给我审批的（默认）/ outbox 我发起的',
    enum: APPROVAL_BOXES,
    default: 'inbox',
  })
  @IsOptional()
  @IsIn([...APPROVAL_BOXES], { message: 'box 取值非法' })
  box?: ApprovalBox = 'inbox';

  @ApiPropertyOptional({
    description: '按状态过滤，逗号分隔，命中任一即返回；省略为全部状态',
    example: 'approved,rejected',
  })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : [],
  )
  @IsArray({ message: 'status 需为逗号分隔的状态值' })
  @IsString({ each: true, message: 'status 需为逗号分隔的状态值' })
  @IsIn([...APPROVAL_STATUSES], {
    each: true,
    message: 'status 取值非法',
  })
  status?: ApprovalStatus[];

  @ApiPropertyOptional({
    description: '限定到本人所在的某个课题组；非法或非本人所在组时返回空页',
  })
  @IsOptional()
  @IsString()
  teamId?: string;

  @ApiPropertyOptional({ description: '页码，从 1 开始', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page 需为整数' })
  @Min(1, { message: 'page 最小为 1' })
  page?: number = 1;

  @ApiPropertyOptional({ description: '每页条数，上限 100', default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'size 需为整数' })
  @Min(1, { message: 'size 最小为 1' })
  @Max(100, { message: 'size 最大为 100' })
  size?: number = 20;
}
