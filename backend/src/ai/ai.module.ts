import { Module } from '@nestjs/common';
import { AiService } from './ai.service';

/**
 * AI 能力模块（卡 M-1+，线③）。
 *
 * 只提供 DeepSeek 客户端（结构化会议纪要）。
 * ASR（语音转写）暂留接口——DeepSeek 没有公开的语音 API，
 * 音频文件先允许上传存进 file 表，转写环节等有可用服务再接。
 */
@Module({
  providers: [AiService],
  exports: [AiService],
})
export class AiModule {}
