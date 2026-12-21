/**
 * 个人主页相关常量（线③ 卡 E-3）。
 *
 * 可见范围三档：public 所有人可见 / friends 仅好友可见 / private 仅自己可见。
 */

/** 主页可见范围取值域（与 user.profile_visibility 列注释一致） */
export const PROFILE_VISIBILITIES = ['public', 'friends', 'private'] as const;

export type ProfileVisibility = (typeof PROFILE_VISIBILITIES)[number];

/** 可见范围中文名（前端展示用，后端也用于错误提示） */
export const PROFILE_VISIBILITY_LABELS: Record<ProfileVisibility, string> = {
  public: '所有人可见',
  friends: '仅好友可见',
  private: '仅自己可见',
};

/** 个人简介最大长度（与 user.bio VARCHAR(500) 对齐） */
export const BIO_MAX_LENGTH = 500;

/**
 * 个人主页板块展示开关（Issue #132）。
 *
 * 取值 0/1 与 user.profile_show_* 列一致；开关叠加在 profile_visibility 档位之上，
 * 仅控制是否对他人展示，本人始终可见。
 */
export const PROFILE_SECTION_TOGGLE_VALUES = [0, 1] as const;

export type ProfileSectionToggle =
  (typeof PROFILE_SECTION_TOGGLE_VALUES)[number];

/** User 模型上的三个板块开关字段名 */
export const PROFILE_SECTION_KEYS = [
  'profileShowTeams',
  'profileShowAchievements',
  'profileShowStats',
] as const;

export type ProfileSectionKey = (typeof PROFILE_SECTION_KEYS)[number];

/**
 * 个人画像可见度（2026-12-19）。
 *
 * 三档，仅约束**他人视角**（本人永远看到全量，与 profile_show_* 规则一致）：
 *   - full   完全可见：日粒度方格 + 数字 + 方向标签明细；
 *   - coarse 仅粗粒度：同样的方格形状，但不给任何数字、hover 提示与图例；
 *   - hidden 完全不可见：画像板块整体不返回。
 *
 * 取值与 user.profile_portrait_visibility 列注释一致。
 */
export const PROFILE_PORTRAIT_VISIBILITIES = [
  'full',
  'coarse',
  'hidden',
] as const;

export type ProfilePortraitVisibility =
  (typeof PROFILE_PORTRAIT_VISIBILITIES)[number];

/** 画像标签最多展示几个（超出由前端折叠，后端硬上限） */
export const PROFILE_TAG_MAX = 12;

/**
 * 预设研究方向标签（2026-12-19）。
 *
 * 用途：**只作可选清单**，绝不自动填充。
 * 理由：画像是自我声明——替用户挂上他没做过的方向，别人会据此误判他的研究领域。
 * 所以没有文献标签的人看到的是「一份可以挑的清单 + 引导」，而不是被凑满 12 个。
 *
 * 取值刻意与站内已有的标签体系（community_tag 的 course/competition 类）错开：
 * 那套是「竞赛 / 课程」，这里要的是「研究领域」。
 */
export const PRESET_RESEARCH_TAGS = [
  '机器学习',
  '大语言模型',
  '数据挖掘',
  '知识图谱',
  '计算机视觉',
  '自然语言处理',
  '推荐系统',
  '软件工程',
  '分布式系统',
  '网络安全',
  '人机交互',
  '量化分析',
] as const;

/** 自定义 / 预设标签的单个长度上限（与 user_profile_tag.tag VARCHAR(50) 对齐） */
export const PROFILE_TAG_LENGTH_MAX = 50;

/**
 * 画像下钻单日最多的明细条数。
 *
 * 为什么设上限：一天的事件理论上可以很多，而画面只是一格下钻，
 * 不需要一次拉全；200 条足够覆盖绝大多数真实使用，同时防止单次响应过大。
 * 超出部分在 counts 里仍然计数，所以六维汇总不会因此变少。
 */
export const PORTRAIT_DAY_EVENT_LIMIT = 200;

/**
 * 对外 UID 的字符集：U 前缀 + 10 位数字。
 *
 * 选数字段而非纯随机串的原因：便于人工口述与核对（形如 U0000000123），
 * 唯一性由 uk_user_public_uid 兜底，生成时还会做一次冲突重试。
 */
export const PUBLIC_UID_PREFIX = 'U';
export const PUBLIC_UID_DIGITS = 10;
export const PUBLIC_UID_PATTERN = /^U\d{10}$/;

/** 生成一个候选 UID（不含冲突检测，冲突由调用方重试） */
export function generatePublicUid(): string {
  const max = 10 ** PUBLIC_UID_DIGITS;
  const num = Math.floor(Math.random() * max);
  return `${PUBLIC_UID_PREFIX}${String(num).padStart(PUBLIC_UID_DIGITS, '0')}`;
}

/**
 * 头像地址允许的本站前缀（评审意见 D2）。
 *
 * 头像会在**所有看到它的人的浏览器**里加载——顶栏、好友列表、组队广场卡片，
 * 每一处都是一个自动发起的外部请求。若允许存外站 URL，
 * 攻击者就能借用户的头像位收集访问者的 IP / Referer（甚至做 CSRF 侧的探测）。
 *
 * 因此头像只接受本站文件上传接口（`/api/v1/files/...`）返回的相对地址。
 * 空串是合法值——表示「用昵称首字母生成默认头像」。
 */
export const AVATAR_ALLOWED_PREFIX = '/api/v1/files/';

/**
 * 校验头像地址是否可接受。
 *
 * @returns true 表示可以落库
 */
export function isAllowedAvatarUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === '') {
    return true; // 空串 = 用默认头像
  }
  // 必须是本站相对路径，且以允许的前缀开头。
  // 顺带挡掉协议相对地址（//evil.com/x.png）与任何绝对 URL。
  if (trimmed.startsWith('//')) {
    return false;
  }
  if (!trimmed.startsWith('/')) {
    return false;
  }
  return trimmed.startsWith(AVATAR_ALLOWED_PREFIX);
}
