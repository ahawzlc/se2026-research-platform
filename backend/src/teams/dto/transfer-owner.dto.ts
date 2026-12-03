import { Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * 转让组长身份的请求体。
 * 转让后目标成员成为 owner，原组长降为 admin。
 */
export class TransferOwnerDto {
  @ApiProperty({ description: '新组长的用户 ID', example: '2' })
  @Matches(/^\d+$/, { message: '新组长用户 ID 必须为正整数字符串' })
  newOwnerUserId!: string;
}
