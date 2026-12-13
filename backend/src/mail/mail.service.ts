import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

/** 密码重置验证码邮件主题（前端 / 用户可见文案） */
const CODE_SUBJECT = '【科研协作平台】密码重置验证码';

/**
 * 邮件发送服务（Issue #117 忘记密码）。
 *
 * 两种传输方式：
 *   - console（默认）：验证码只打日志，够本地联调与验收演示；
 *   - smtp：走 nodemailer 真实发信，需 MAIL_HOST 等配置齐全。
 *
 * 配置缺失时**不阻断**业务流程：降级为 console 并记 warn，
 * 避免邮箱配置问题导致「忘记密码」接口 500。
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  /** 发送密码重置验证码；失败向上抛，由调用方决定是否吞掉 */
  async sendCode(email: string, code: string): Promise<void> {
    const transport = this.config.get<string>('MAIL_TRANSPORT', 'console');
    const host = this.config.get<string>('MAIL_HOST', '').trim();

    if (transport !== 'smtp') {
      this.logToConsole(email, code);
      return;
    }
    if (!host) {
      this.logger.warn(
        'MAIL_TRANSPORT=smtp 但 MAIL_HOST 未配置，已降级为 console 输出验证码',
      );
      this.logToConsole(email, code);
      return;
    }

    const configuredPort = Number(this.config.get<string>('MAIL_PORT', '587'));
    // 空串 / 非数字时回落到 587，避免 createTransport 收到 port 0
    const port =
      Number.isInteger(configuredPort) && configuredPort > 0
        ? configuredPort
        : 587;
    const user = this.config.get<string>('MAIL_USER', '');
    const pass = this.config.get<string>('MAIL_PASS', '');
    const from =
      this.config.get<string>('MAIL_FROM', '') ||
      user ||
      'no-reply@se2026.local';

    const transporter = nodemailer.createTransport({
      host,
      port,
      // 465 为隐式 TLS，其余端口按 STARTTLS 处理（nodemailer 自动升级）
      secure: port === 465,
      ...(user ? { auth: { user, pass } } : {}),
    });

    await transporter.sendMail({
      from,
      to: email,
      subject: CODE_SUBJECT,
      text: [
        `您的密码重置验证码是：${code}`,
        '',
        '该验证码 10 分钟内有效，若非本人操作请忽略。',
      ].join('\n'),
    });
  }

  private logToConsole(email: string, code: string): void {
    this.logger.log(`[mail:console] 发往 ${email} 的密码重置验证码：${code}`);
  }
}
