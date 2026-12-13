import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** 重置密码：用户名 + 邮箱收到的 6 位验证码 + 新密码 */
export class ResetPasswordDto {
  @ApiProperty({ description: '用户名', example: 'zhangsan' })
  @IsString()
  @IsNotEmpty({ message: '请输入用户名' })
  @MaxLength(50, { message: '用户名最长 50 个字符' })
  username!: string;

  @ApiProperty({ description: '邮箱收到的 6 位数字验证码', example: '123456' })
  @IsString()
  @Matches(/^\d{6}$/, { message: '验证码需为 6 位数字' })
  code!: string;

  @ApiProperty({
    description: '新密码：8-32 位，须同时包含字母和数字（与注册规则一致）',
    example: 'NewPass1234',
  })
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).{8,32}$/, {
    message: '密码需为 8-32 位且同时包含字母和数字',
  })
  newPassword!: string;
}
