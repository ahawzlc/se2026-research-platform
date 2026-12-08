/**
 * AI 能力相关常量（卡 M-1+，线③）。
 */

/** DeepSeek 官方 OpenAI 兼容端点 */
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';

/** 默认模型（DeepSeek-V3 对应 deepseek-chat） */
export const DEEPSEEK_DEFAULT_MODEL = 'deepseek-chat';

/** 默认超时（毫秒）：总结是用户可感知的等待，超过 60s 基本等于失败 */
export const DEEPSEEK_DEFAULT_TIMEOUT_MS = 60_000;

/**
 * 生成结构化纪要时用的系统提示词。
 *
 * 关键约束：
 *   1. **只输出 JSON**——后端要解析成 { topic, conclusion, todos[] }，
 *      模型多输出一句寒暄就会解析失败；
 *   2. **待办用 `- [ ] ` 前缀**——Issue #69 明确要求前端能直接渲染成
 *      Markdown 复选框列表，转看板任务时也靠这个标记识别；
 *   3. **不许编造**——讨论区没有的内容不许补，宁可留空。
 */
export const MEETING_SUMMARY_SYSTEM_PROMPT = `你是一个科研项目组的会议纪要助手。你会收到一场会议的讨论记录（可能来自聊天记录、转写文本或会议文档）。

请严格按下面的 JSON 结构输出，**不要输出任何 JSON 以外的文字**（不要 Markdown 代码块、不要解释）：

{
  "topic": "本次会议的主题，一句话",
  "conclusion": "本次会议达成的结论，一段话",
  "todos": ["待办事项一", "待办事项二"]
}

要求：
1. "topic" 概括会议讨论的核心议题；若讨论过于发散无法概括，写"未形成明确主题"。
2. "conclusion" 总结讨论中实际达成的共识与决定；没有明确结论就写"本次会议未形成明确结论"。
3. "todos" 列出讨论中明确产生的行动项，每条以 "- [ ] " 开头（如 "- [ ] 张三整理实验数据"）。
   若讨论中没有任何行动项，返回空数组 []。
4. **只依据给出的讨论记录**，不要编造未提及的人名、任务、结论或数据。
   记录里没提到的信息一律不要写。`;

/**
 * 会议纪要来源枚举（写 meeting.minutes_source）。
 *
 * 取值与**卡 A-1 冻结版**（#90 已上线）一致：
 * manual 人工编辑 / discussion 由讨论区消息生成 / document 由上传文档经 AI 生成 /
 * audio 由上传音频经 AI 生成；**无纪要时为空串**（不是 'none'）。
 *
 * 注意：原方案里的 'ai' / 'upload' 两个值**没有采用**——
 * 冻结版把「谁触发的生成」拆成了 discussion / document / audio 三个具体来源，
 * 「人工写」才是 manual。冻结版更细，改用它。
 */
export const MINUTES_SOURCE = {
  /** 人工填写 / 人工编辑 */
  MANUAL: 'manual',
  /** 由讨论区消息经 AI 生成 */
  DISCUSSION: 'discussion',
  /** 由上传的文档经 AI 生成 */
  DOCUMENT: 'document',
  /** 由上传的音频经 AI 生成 */
  AUDIO: 'audio',
} as const;
export type MinutesSource =
  (typeof MINUTES_SOURCE)[keyof typeof MINUTES_SOURCE];

/**
 * 纪要生成状态枚举（写 meeting.minutes_status）。
 *
 * 取值与**卡 A-1 冻结版**（#90 已上线）一致：
 * none 无 / pending 生成中 / ready 已生成 / failed 失败。
 *
 * 注意：原方案里的 'idle' / 'done' **没有采用**——
 * 冻结版用 'none' 表示「还没生成过」、'ready' 表示「已生成」。
 */
export const SUMMARY_STATUS = {
  /** 还没生成过（列默认值） */
  NONE: 'none',
  /** 生成中（异步任务已发起，结果还没回来） */
  PENDING: 'pending',
  /** 已生成 */
  READY: 'ready',
  /** 失败（错误信息在 minutes_error） */
  FAILED: 'failed',
} as const;
export type SummaryStatus =
  (typeof SUMMARY_STATUS)[keyof typeof SUMMARY_STATUS];

/**
 * 支持上传做总结的文件扩展名（音频 + 文档）。
 *
 * 音频白名单是 Issue #69 明确要求的扩展：
 *   在原有的 pdf/doc/docx/ppt/pptx/xls/xlsx/txt/md/zip/png/jpg/jpeg 之外
 *   加 mp3 / wav / m4a / webm / ogg。
 *
 * ASR（语音转文字）**暂留接口**——DeepSeek 目前没有公开的语音转写 API，
 * 所以音频文件先允许上传、存进 file 表，转写环节先留一个明确的 TODO 落点，
 * 等有可用的 ASR 服务再接。这里不假装能处理音频。
 */
export const SUMMARY_UPLOAD_EXT =
  'pdf,doc,docx,ppt,pptx,txt,md,mp3,wav,m4a,webm,ogg';

/** 音频扩展名（ASR 接口预留：这些类型将来要走语音转写） */
export const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.webm', '.ogg']);

/**
 * 送给 AI 的讨论记录字符上限。
 *
 * DeepSeek 上下文够长，但把整个讨论区几千条消息全塞进去既慢又贵，
 * 而且真正有信息量的是最近的讨论。超出的部分**从最早的开始丢**
 * （保留最近的讨论）。
 */
export const SUMMARY_CONTEXT_MAX_CHARS = 24_000;

/** 单个会议纪要最多转多少条待办（防模型吐出一长串） */
export const SUMMARY_MAX_TODOS = 50;

/**
 * 「生成中」状态的最长有效期（毫秒）——超过就视为 stale（卡 S3）。
 *
 * 背景：S1 给 `summarize` 加了并发守卫（条件更新抢 pending，抢不到 → 409）。
 * 但守卫留下了��个边界——**AI 生成期间进程被杀掉**（部署重启、容器重建、
 * OOM），`catch` 不会执行，`minutes_status` 就**永远留在 pending**，
 * 该会议的纪要重新生成会**永远 409**「正在生成中」，只能人工改库恢复。
 *
 * 这个常量是那道兜底的判据：pending 超过这么久 → 认定生成已死 → 放行重试。
 *
 * 取值 = AI 超时（60s）+ 缓冲（30s）。
 * 缓冲要给够：请求刚发出时 AI 可能正跑满 60s，
 * 加上「标记 pending → 真正发起 fetch」的间隙，60s 整会误杀正常的生成。
 */
export const SUMMARY_PENDING_STALE_MS = 90_000;
