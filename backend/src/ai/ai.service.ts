import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BizException } from '../common/result';
import {
  DEEPSEEK_BASE_URL,
  DEEPSEEK_DEFAULT_MODEL,
  DEEPSEEK_DEFAULT_TIMEOUT_MS,
  MEETING_SUMMARY_SYSTEM_PROMPT,
  SUMMARY_MAX_TODOS,
} from './ai.constants';

/**
 * AI 调用失败（卡 M-1+，线③）。
 *
 * **关键：`userMessage` 是可以给用户看的脱敏文案，`detail` 只进服务端日志。**
 *
 * 为什么必须分开：OpenAI 兼容网关的 401 响应体里**常回显请求用的 key**
 * （例如 `{"error":{"message":"Incorrect API key provided: sk-xxxx"}}`）。
 * 若把响应体原样拼进异常消息 → 写进 `meeting.minutes_error` →
 * `get()` 返回给全组成员 → **等于把 DEEPSEEK_API_KEY 泄漏给全组**。
 *
 * 所以对外只说「AI 服务调用失败（HTTP 401）」，响应体一律进 Logger。
 */
export class AiCallError extends Error {
  /** 给用户看的脱敏文案 */
  readonly userMessage: string;
  /** 只进服务端日志的细节（可能含上游响应体） */
  readonly detail: string;

  constructor(userMessage: string, detail: string) {
    super(userMessage);
    this.name = 'AiCallError';
    this.userMessage = userMessage;
    this.detail = detail;
  }
}

/** 结构化纪要的解析结果 */
export interface StructuredSummary {
  /** 本次会议的主题 */
  topic: string;
  /** 达成的结论 */
  conclusion: string;
  /** 待办事项（每条已带 "- [ ] " 前缀） */
  todos: string[];
}

/** DeepSeek 客户端（卡 M-1+，线③）。
 *
 * 走 OpenAI 兼容的 `/chat/completions` 端点——DeepSeek 的接口与 OpenAI 完全一致，
 * 所以只用 fetch，不引 SDK（少一个依赖，也少一个升级风险）。
 *
 * **Key 从环境变量读，不入库、不进日志**（DEEPSEEK_API_KEY）。
 * 未配置 Key 时**不报错**，而是把「未配置」原样抛给上层，
 * 上层据此把 summary_status 标成 failed 并写明原因——
 * 这样本地开发没 Key 也能跑通全链路，只是总结这一步会失败。
 */
@Injectable()
export class AiService {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>('DEEPSEEK_API_KEY', '') ?? '';
    this.baseUrl = (
      this.config.get<string>('DEEPSEEK_BASE_URL', DEEPSEEK_BASE_URL) ??
      DEEPSEEK_BASE_URL
    ).replace(/\/+$/, '');
    this.model =
      this.config.get<string>('DEEPSEEK_MODEL', DEEPSEEK_DEFAULT_MODEL) ??
      DEEPSEEK_DEFAULT_MODEL;
    this.timeoutMs = Number(
      this.config.get<string>(
        'DEEPSEEK_TIMEOUT_MS',
        String(DEEPSEEK_DEFAULT_TIMEOUT_MS),
      ),
    );
  }

  /** 是否已配置 API Key（前端据此决定要不要显示「AI 总结」按钮） */
  get isConfigured(): boolean {
    return this.apiKey.trim().length > 0;
  }

  /**
   * 生成结构化会议纪要。
   *
   * @param context 讨论记录全文（讨论区消息 / 上传文档的正文）
   * @param meetingTitle 会议主题（给模型一点上下文）
   */
  async summarizeMeeting(
    context: string,
    meetingTitle: string,
  ): Promise<StructuredSummary> {
    if (!this.isConfigured) {
      throw BizException.param(
        '未配置 DEEPSEEK_API_KEY，无法自动总结（请在环境变量中配置后重试）',
      );
    }

    const userPrompt = [
      `会议主题：${meetingTitle}`,
      '',
      '以下是这场会议的讨论记录 / 文档正文：',
      '---',
      context,
      '---',
      '',
      '请按系统提示词要求的 JSON 结构输出本场会议的结构化纪要。',
    ].join('\n');

    const raw = await this.chat(MEETING_SUMMARY_SYSTEM_PROMPT, userPrompt);
    return this.parseSummary(raw);
  }

  /**
   * 调 DeepSeek 的 chat/completions。
   *
   * 超时用 AbortController 控制——不设超时的 HTTP 请求可能挂到天荒地老，
   * 而用户已经等在页面上了。
   */
  private async chat(
    systemPrompt: string,
    userPrompt: string,
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          // 温度调低：纪要要的是忠实复述，不是创意写作
          temperature: 0.2,
          response_format: { type: 'json_object' },
        }),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AiCallError(
          `AI 总结超时（${this.timeoutMs}ms），请稍后重试`,
          `DeepSeek 请求超时（${this.timeoutMs}ms）`,
        );
      }
      // 网络错误：消息本身不含敏感信息，但统一走脱敏路径，别让上层误当普通 Error 处理
      const raw = (error as Error).message;
      throw new AiCallError(
        '无法连接 AI 服务，请检查网络后重试',
        `调用 DeepSeek 失败：${raw}`,
      );
    }
    clearTimeout(timer);

    if (!response.ok) {
      // 上游响应体**可能回显 API Key**（OpenAI 兼容网关的 401 常见），
      // 所以它只进服务端日志，对外只给一句脱敏文案。
      const rawBody = await response.text().catch(() => '');
      const logger = new Logger(AiService.name);
      logger.error(
        `DeepSeek 返回 ${response.status}：${rawBody.slice(0, 500)}`,
      );
      throw new AiCallError(
        `AI 服务调用失败（HTTP ${response.status}），请稍后重试或联系管理员`,
        `DeepSeek 返回 ${response.status}：${rawBody.slice(0, 500)}`,
      );
    }

    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('DeepSeek 返回内容为空');
    }
    return content;
  }

  /**
   * 解析模型返回的 JSON。
   *
   * 模型有时会在 JSON 前后带 ```json 代码块围栏——这里剥掉。
   * 剥完还解析不了就抛错，让上层把 summary_error 写清楚，
   * 而不是把半截 JSON 当纪要存进去。
   */
  private parseSummary(raw: string): StructuredSummary {
    const text = raw.trim();
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    const candidate = (fenced ? fenced[1] : text).trim();

    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      throw new Error('AI 返回的内容不是合法 JSON，无法生成结构化纪要');
    }
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('AI 返回的结构不是对象，无法生成结构化纪要');
    }

    const obj = parsed as {
      topic?: unknown;
      conclusion?: unknown;
      todos?: unknown;
    };

    const topic = typeof obj.topic === 'string' ? obj.topic.trim() : '';
    const conclusion =
      typeof obj.conclusion === 'string' ? obj.conclusion.trim() : '';

    // todos 可能是数组，也可能是模型吐出来的一整段文本——两种都收
    const rawTodos: string[] = Array.isArray(obj.todos)
      ? obj.todos.filter((t): t is string => typeof t === 'string')
      : typeof obj.todos === 'string' && obj.todos.trim()
        ? obj.todos
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
        : [];

    // 统一加上 "- [ ] " 前缀（模型有时会漏），并去重
    const seen = new Set<string>();
    const todos: string[] = [];
    for (const raw of rawTodos) {
      const text2 = raw
        .trim()
        .replace(/^[-*]\s*\[[ xX]\]\s*/, '')
        .replace(/^[-*]\s*/, '')
        .trim();
      if (!text2 || seen.has(text2)) continue;
      seen.add(text2);
      todos.push(`- [ ] ${text2}`);
      if (todos.length >= SUMMARY_MAX_TODOS) break;
    }

    return { topic, conclusion, todos };
  }
}
