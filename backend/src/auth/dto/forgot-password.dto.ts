import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/** 忘记密码：按用户名向绑定邮箱发送验证码 */
export class ForgotPasswordDto {
  @ApiProperty({ description: '用户名', example: 'zhangsan' })
  @IsString()
  @IsNotEmpty({ message: '请输入用户名' })
  @MaxLength(50, { message: '用户名最长 50 个字符' })
  username!: string;
}
