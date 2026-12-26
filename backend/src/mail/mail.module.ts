import { Module } from '@nestjs/common';
import { MailService } from './mail.service';

/**
 * 邮件模块（Issue #117 忘记密码）。
 *
 * 不做 @Global：目前只有 AuthModule 需要发信，
 * 显式 import 比全局单例更容易看出依赖关系。
 */
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
