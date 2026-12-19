import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DIMENSIONS } from './participation';

export class StatsQuery {
  @ApiProperty({ description: '课题组 id（字符串）' })
  @Matches(/^[1-9][0-9]{0,19}$/, { message: 'teamId 需为正整数字符串' })
  teamId!: string;
}
export class DetailsQuery extends StatsQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[1-9][0-9]{0,19}$/)
  userId?: string;

  @ApiPropertyOptional({ enum: DIMENSIONS.map((d) => d.key) })
  @IsOptional()
  @IsIn(DIMENSIONS.map((d) => d.key))
  dimension?: string;

  @ApiPropertyOptional({ description: '北京时间周一，yyyy-MM-dd' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  weekStart?: string;

  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  page: number = 1;

  @ApiPropertyOptional({ default: 10 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  size: number = 10;
}

/** 个人协作足迹查询参数（docs/01 §七「个人协作足迹」，禁止额外参数） */
export class FootprintQuery {
  @ApiPropertyOptional({
    description: '统计天数（含今天），7–731',
    default: 371,
  })
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(731)
  days: number = 371;
}
