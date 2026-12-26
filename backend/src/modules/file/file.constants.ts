/** 与 .env.example 的 UPLOAD_MAX_SIZE_MB 默认值保持一致 */
export const DEFAULT_MAX_SIZE_MB = 50;

/**
 * 默认扩展名白名单，与 .env.example 的 UPLOAD_ALLOWED_EXT 默认值保持一致。
 *
 * 卡 M-1+（线③）：新增音频扩展名 mp3 / wav / m4a / webm / ogg——
 * 会议音频材料的上传白名单（Issue #69 明确要求扩展这 5 种）。
 *
 * ⚠️ 音频只是**允许上传并保存**，转写（ASR）接口尚未接入——
 * DeepSeek 目前没有公开的语音转写 API。详见 ai.constants.ts 的 AUDIO_EXT 注释。
 */
export const DEFAULT_ALLOWED_EXT =
  'pdf,doc,docx,ppt,pptx,xls,xlsx,txt,md,zip,png,jpg,jpeg,mp3,wav,m4a,webm,ogg';

/** FileInterceptor 的硬上限（MB），防止超大文件进内存；service 会按配置再检查一次 */
export const INTERCEPTOR_MAX_SIZE_MB = 50;
