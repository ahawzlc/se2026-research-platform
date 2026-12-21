import { Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * 画像下钻：按北京时间自然日取当天明细。
 *
 * 只校验格式，日期是否真实存在（如 2026-02-30）由 service 用 beijingDayRange 判定，
 * 那里已经有统一的解析逻辑，不在 DTO 里重复一份日历规则。
 */
export class PortraitDayQueryDto {
  @ApiProperty({
    description: '北京时间自然日，格式 yyyy-MM-dd',
    example: '2026-12-16',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date 必须是 yyyy-MM-dd 格式' })
  date!: string;
}
