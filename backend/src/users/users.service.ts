import { Injectable } from '@nestjs/common';
import type { Prisma, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BizException } from '../common/result';
import {
  formatDateTime,
  toIdString,
  beijingDayRange,
  beijingToday,
} from '../common/datetime';
import { parseId } from '../common/team-access';
import { areFriends } from '../common/friendship-access';
import { isUniqueViolation } from '../common/prisma-errors';
import { DIMENSIONS } from '../activity/analysis/participation';
import {
  generatePublicUid,
  isAllowedAvatarUrl,
  PROFILE_PORTRAIT_VISIBILITIES,
  PROFILE_SECTION_KEYS,
  PROFILE_SECTION_TOGGLE_VALUES,
  PROFILE_TAG_MAX,
  PROFILE_TAG_LENGTH_MAX,
  PORTRAIT_DAY_EVENT_LIMIT,
  PRESET_RESEARCH_TAGS,
  PROFILE_VISIBILITIES,
  type ProfilePortraitVisibility,
  type ProfileSectionToggle,
  type ProfileVisibility,
} from './user.constants';
import type { UpdateUserProfileDto } from './dto/update-user-profile.dto';

/** 我与对方的关系 */
export type UserRelation =
  'none' | 'pending_sent' | 'pending_received' | 'friends';

/** 对外暴露的用户主页资料（绝不含 passwordHash） */
export interface UserProfileView {
  id: string;
  /**
   * 登录名。
   *
   * **仅本人视角返回**（isSelf=true）；查看他人主页时不返回——
   * 引入 UID 的理由之一就是「登录名不愿被展示」（评审意见 C2②）。
   * 他人视角用 nickname（可为空串）与 publicUid 兜底展示。
   */
  username?: string;
  nickname: string;
  avatar: string;
  /** 对外 UID，唯一且创建后不可变 */
  publicUid: string;
  /**
   * 简介 / 注册时间 / 可见范围。
   *
   * **仅本人、好友、同有效课题组的查看者返回**（Issue #79）：
   * 无关登录用户只能拿到基础身份字段（id/nickname/avatar/publicUid），
   * 防止按自增 id 枚举读走 bio 与注册时间。
   */
  bio?: string;
  profileVisibility?: ProfileVisibility;
  createdAt?: string;
  /** 个人主页板块展示开关（**仅本人视角返回**）：1 展示 / 0 仅本人可见 */
  profileShowTeams?: ProfileSectionToggle;
  profileShowAchievements?: ProfileSectionToggle;
  profileShowStats?: ProfileSectionToggle;
  /** 个人画像可见度（**仅本人视角返回**）：full / coarse / hidden */
  profilePortraitVisibility?: ProfilePortraitVisibility;
  /** 我与该用户的关系 */
  relation: UserRelation;
  /** 是否为当前登录用户本人 */
  isSelf: boolean;
}

/** 个人主页板块开关设置（仅本人视角返回） */
export interface ProfileShowSettings {
  teams: boolean;
  achievements: boolean;
  stats: boolean;
  /** 画像三档当前值（仅本人视角）：full / coarse / hidden */
  portrait: ProfilePortraitVisibility;
}

/** 个人主页「加入的课题组」板块条目 */
export interface ProfileSectionTeam {
  id: string;
  name: string;
  role: string;
  joinedAt: string;
}

/** 个人主页「取得的成果」板块条目 */
export interface ProfileSectionAchievement {
  id: string;
  title: string;
  type: string;
  projectName: string;
  approvalStatus: string;
  createdAt: string;
}

/** 个人主页「取得的成果」板块（最近 10 条 + 总数） */
export interface ProfileSectionAchievements {
  total: number;
  list: ProfileSectionAchievement[];
}

/** 参与足迹六维计数条目（与 docs/03 维度划分一致） */
export interface ProfileSectionDimension {
  key: string;
  label: string;
  count: number;
}

/** 参与足迹按课题组计数条目 */
export interface ProfileSectionTeamStat {
  name: string;
  count: number;
}

/** 个人主页「参与足迹」板块（轻量版，仅原始计数，不打分不归一化） */
export interface ProfileSectionStats {
  totalEvents: number;
  activeDays: number;
  dimensions: ProfileSectionDimension[];
  teams: ProfileSectionTeamStat[];
}

/** 画像热力图里的一格（按北京时间自然日） */
export interface ProfilePortraitDay {
  /** yyyy-MM-dd */
  date: string;
  /** 0-4 档位：full 由真实计数换算，coarse 同形但不给 count */
  level: number;
  /** 当日事件数：coarse 档不返回 */
  count?: number;
  /** 六维拆分：coarse 档不返回 */
  counts?: Record<string, number>;
}

/** 画像里的方向标签 */
export interface ProfilePortraitTag {
  tag: string;
  /** 该标签下的文献数 */
  count: number;
  /** 是否本人已勾选展示 */
  selected: boolean;
}

/** 个人画像板块（2026-12-19） */
export interface ProfileSectionPortrait {
  /** 他人视角的粒度：full 完全可见 / coarse 仅粗粒度（本人视角恒为 full） */
  mode: 'full' | 'coarse';
  /** 固定 53 列 × 7 行 = 371 格（从周一起） */
  days: ProfilePortraitDay[];
  /** 月份标签：两档都给（只是导航坐标） */
  months: { column: number; label: string }[];
  /** 方向标签：coarse 档为空数组 */
  tags: ProfilePortraitTag[];
  /** 以下四项仅 full 档返回 */
  totalEvents?: number;
  activeDays?: number;
  /** 连续活跃天数（截至今天或昨天） */
  streak?: number;
  /** 最活跃的一天 */
  bestDay?: { date: string; count: number };
}

/** 画像下钻里的一条事件（Issue #131「某天做了什么」） */
export interface ProfilePortraitEvent {
  /** 北京时间 yyyy-MM-dd HH:mm:ss */
  at: string;
  /** 原始行为类型，如 task_done */
  type: string;
  /** 六维归属，无归属时为 null */
  dimension: string | null;
  /** 事件指向对象的标题（已删或无权查看时为空串） */
  title: string;
  /** 所属项目名（没有项目时为空串） */
  projectName: string;
}

/** 画像下钻：某一天的汇总与明细 */
export interface ProfilePortraitDayDetail {
  /** yyyy-MM-dd（北京时间自然日） */
  date: string;
  /** 当天事件数（与热力图格子同口径） */
  count: number;
  /** 六维拆分；他人 coarse 档只给这一项 */
  counts: Record<string, number>;
  /** 逐条事件；coarse 档为空数组 */
  events: ProfilePortraitEvent[];
}

/** 标签候选（本人设置面板用） */
export interface ProfileTagCandidates {
  /** 我所有文献标签及计数，按计数降序 */
  available: { tag: string; count: number }[];
  /** 预设研究方向（只作可选清单，不自动填充；已在我的文献标签里的不重复列出） */
  presets: string[];
  /** 已勾选展示的标签 */
  selected: string[];
  /** 未勾选过时前端预览用的默认值（计数最高的前几个） */
  defaults: string[];
}

/** `GET /users/:id/profile-sections` 返回体 */
export interface ProfileSectionsView {
  /** 板块展示开关（仅本人视角返回） */
  showSettings?: ProfileShowSettings;
  teams?: ProfileSectionTeam[];
  achievements?: ProfileSectionAchievements;
  stats?: ProfileSectionStats;
  /** 个人画像：受 profile_portrait_visibility 三档控制 */
  portrait?: ProfileSectionPortrait;
}

/**
 * 个人主页服务（线③ 卡 E-3）。
 *
 * 覆盖三件事：
 *   1. 我的主页：查看/修改自己的资料（昵称、头像、简介、可见范围）；
 *   2. 他人主页：按 id 或 UID 查看，可见范围由 profileVisibility 决定；
 *   3. UID 分配：注册时自动分配，存量用户由迁移脚本回填。
 *
 * **可见范围判定**（红线 9 的延伸）：
 *   - public：所有登录用户可见；
 *   - friends：仅互为好友的用户可见；
 *   - private：仅本人可见。
 *   判定一律回查 friendship 表，不依赖前端传参。
 */
@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  // ================================================================ 我的主页

  /** 当前登录用户的完整主页信息 */
  async myProfile(userId: string): Promise<UserProfileView> {
    const user = await this.findActiveUser(userId);
    // 存量用户首次访问时懒分配 UID（迁移脚本不回填，见 ensurePublicUid 注释）
    await this.ensurePublicUid(user.id);
    const fresh = await this.findActiveUser(userId);
    return this.toProfileView(fresh, { relation: 'none', isSelf: true });
  }
  /**
   * 更新我的主页资料。
   *
   * 只允许改 nickname / avatar / bio / profileVisibility / 三个板块开关；
   * publicUid 与 username 均不可改（UID 创建后不可变是本卡的明确决策）。
   */
  async updateMyProfile(
    userId: string,
    dto: UpdateUserProfileDto,
  ): Promise<UserProfileView> {
    const hasAny =
      dto.nickname !== undefined ||
      dto.avatar !== undefined ||
      dto.bio !== undefined ||
      dto.profileVisibility !== undefined ||
      dto.profileShowTeams !== undefined ||
      dto.profileShowAchievements !== undefined ||
      dto.profileShowStats !== undefined ||
      dto.profilePortraitVisibility !== undefined;
    if (!hasAny) {
      throw BizException.param('请至少提供要修改的字段');
    }

    const user = await this.findActiveUser(userId);

    // 板块开关只接受 0 / 1（DTO 已校验；直接调用 service 时也兜底）
    const toggleValues: Partial<
      Record<(typeof PROFILE_SECTION_KEYS)[number], unknown>
    > = {
      profileShowTeams: dto.profileShowTeams,
      profileShowAchievements: dto.profileShowAchievements,
      profileShowStats: dto.profileShowStats,
    };
    for (const key of PROFILE_SECTION_KEYS) {
      const value = toggleValues[key];
      if (
        value !== undefined &&
        !PROFILE_SECTION_TOGGLE_VALUES.includes(value as ProfileSectionToggle)
      ) {
        throw BizException.param(`${key} 只能是 0 或 1`);
      }
    }

    // 画像可见度：DTO 已校验，直接调用 service 时也兜底
    if (
      dto.profilePortraitVisibility !== undefined &&
      !PROFILE_PORTRAIT_VISIBILITIES.includes(dto.profilePortraitVisibility)
    ) {
      throw BizException.param(
        `画像可见度必须是 ${PROFILE_PORTRAIT_VISIBILITIES.join(' / ')} 之一`,
      );
    }

    // 昵称：trim 后不能是空串（评审意见 D1）
    // 注册与 PUT /auth/profile 都要求 1-50 字符，这里保持一致。
    // 早期版本只校验长度，实测传纯空格会落库成 ""，导致队友卡片显示空白。
    const nickname = dto.nickname?.trim();
    if (nickname !== undefined && nickname === '') {
      throw BizException.param('昵称不能为空');
    }

    // 头像：只接受本站上传接口返回的地址（评审意见 D2）
    const avatar = dto.avatar?.trim();
    if (avatar !== undefined && !isAllowedAvatarUrl(avatar)) {
      throw BizException.param('头像必须是本站上传接口返回的地址');
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        ...(nickname !== undefined ? { nickname } : {}),
        ...(avatar !== undefined ? { avatar } : {}),
        ...(dto.bio !== undefined ? { bio: dto.bio.trim() } : {}),
        ...(dto.profileVisibility !== undefined
          ? { profileVisibility: dto.profileVisibility }
          : {}),
        ...(dto.profileShowTeams !== undefined
          ? { profileShowTeams: dto.profileShowTeams }
          : {}),
        ...(dto.profileShowAchievements !== undefined
          ? { profileShowAchievements: dto.profileShowAchievements }
          : {}),
        ...(dto.profileShowStats !== undefined
          ? { profileShowStats: dto.profileShowStats }
          : {}),
        ...(dto.profilePortraitVisibility !== undefined
          ? { profilePortraitVisibility: dto.profilePortraitVisibility }
          : {}),
      },
    });
    return this.toProfileView(updated, { relation: 'none', isSelf: true });
  }

  // ================================================================ 他人主页

  /** 按用户 id 查看主页 */
  async profileById(
    viewerId: string,
    idParam: string,
  ): Promise<UserProfileView> {
    const id = parseId(idParam);
    if (id === null) {
      throw BizException.notFound('用户不存在');
    }
    const user = await this.prisma.user.findFirst({
      where: { id, deleted: 0 },
    });
    if (!user) {
      throw BizException.notFound('用户不存在');
    }
    return this.buildViewForViewer(viewerId, user);
  }

  /** 按 UID 查看主页（好友页"通过 UID 添加好友"时先查人） */
  async profileByUid(viewerId: string, uid: string): Promise<UserProfileView> {
    const normalized = uid.trim().toUpperCase();
    const user = await this.prisma.user.findFirst({
      where: { publicUid: normalized, deleted: 0 },
    });
    if (!user) {
      throw BizException.notFound('该 UID 不存在');
    }
    return this.buildViewForViewer(viewerId, user);
  }

  // ================================================================ 主页板块

  /**
   * 个人主页内容板块（Issue #132）。
   *
   * 可见性规则：先做与主页相同的档位判定，通过后再按板块开关裁剪：
   *   - 本人：返回 showSettings + 三板块全量（开关 off 的板块本人照样可见）；
   *   - 他人：不返回 showSettings，只返回开关为 1 的板块；
   *     开关 on 时陌生人 / limited 视角同样可见（#133 场景前提）。
   */
  async getProfileSections(
    viewerId: string,
    idParam: string,
  ): Promise<ProfileSectionsView> {
    const id = parseId(idParam);
    if (id === null) {
      throw BizException.notFound('用户不存在');
    }
    const user = await this.prisma.user.findFirst({
      where: { id, deleted: 0 },
    });
    if (!user) {
      throw BizException.notFound('用户不存在');
    }

    await this.assertProfileVisible(viewerId, user);
    const isSelf = BigInt(viewerId) === user.id;
    const settings: ProfileShowSettings = {
      teams: user.profileShowTeams !== 0,
      achievements: user.profileShowAchievements !== 0,
      stats: user.profileShowStats !== 0,
      portrait: this.portraitVisibilityOf(user.profilePortraitVisibility),
    };

    const result: ProfileSectionsView = {};
    if (isSelf) {
      result.showSettings = settings;
    }
    if (isSelf || settings.teams) {
      result.teams = await this.buildProfileTeams(user.id);
    }
    if (isSelf || settings.achievements) {
      result.achievements = await this.buildProfileAchievements(user.id);
    }
    if (isSelf || settings.stats) {
      result.stats = await this.buildProfileStats(user.id);
    }
    // 个人画像：三档可见度独立于三个 0/1 开关（开关 off 时整块不出现，on 时再由三档决定粒度）
    if (isSelf || settings.stats) {
      const portrait = await this.buildProfilePortrait(
        user.id,
        isSelf,
        user.profilePortraitVisibility,
      );
      if (portrait) {
        result.portrait = portrait;
      }
    }
    return result;
  }

  // ================================================================ 个人画像

  /**
   * 画像热力图某一天的明细（Issue #131「某天做了什么」下钻）。
   *
   * 可见度沿用画像三档：本人恒 full；他人 hidden 直接拒绝，coarse 只给各维度计数
   * 不给逐条事件（逐条事件会暴露具体做了什么，比总数更细）。
   */
  async getProfilePortraitDay(
    viewerId: string,
    idParam: string,
    date: string,
  ): Promise<ProfilePortraitDayDetail> {
    const id = parseId(idParam);
    if (id === null) {
      throw BizException.notFound('用户不存在');
    }
    const user = await this.prisma.user.findFirst({
      where: { id, deleted: 0 },
    });
    if (!user) {
      throw BizException.notFound('用户不存在');
    }
    await this.assertProfileVisible(viewerId, user);

    const isSelf = BigInt(viewerId) === user.id;
    const visibility = isSelf
      ? 'full'
      : this.portraitVisibilityOf(user.profilePortraitVisibility);
    if (visibility === 'hidden') {
      throw BizException.forbidden('该用户未公开活跃明细');
    }

    // 日期必须是合法的北京时间自然日
    const range = beijingDayRange(date);
    if (!range) {
      throw BizException.param('date 必须是 yyyy-MM-dd 格式的有效日期');
    }

    const memberships = await this.prisma.teamMember.findMany({
      where: { userId: user.id, deleted: 0, team: { deleted: 0 } },
      select: { teamId: true },
    });
    const teamIds = [...new Set(memberships.map((m) => m.teamId))];
    if (teamIds.length === 0) {
      return { date, count: 0, counts: {}, events: [] };
    }

    const rows = await this.prisma.activityLog.findMany({
      where: {
        userId: user.id,
        teamId: { in: teamIds },
        createdAt: { gte: range.start, lt: range.end },
      },
      select: {
        id: true,
        userId: true,
        type: true,
        refType: true,
        refId: true,
        weight: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
      take: PORTRAIT_DAY_EVENT_LIMIT,
    });

    // 与热力图同口径：每行都算一次（不做去重与日上限），保证格子的数字与明细对得上
    const counts: Record<string, number> = {};
    for (const row of rows) {
      const dimension = DIMENSIONS.find((d) => d.types.includes(row.type));
      if (!dimension) continue;
      counts[dimension.key] = (counts[dimension.key] ?? 0) + 1;
    }

    if (visibility === 'coarse') {
      return { date, count: rows.length, counts, events: [] };
    }
    // full：批量解析事件指向的对象名称（只取标题与项目，不越权读别组数据）
    const events = await this.describePortraitEvents(user.id, teamIds, rows);
    return { date, count: rows.length, counts, events };
  }

  /**
   * 把流水行翻译成「类型 + 摘要 + 深链」。
   *
   * 只查该用户自己所在组的对象，且只投影标题 / 项目名，
   * 与 activitySources 的边界一致：不返回任何正文或成员信息。
   */
  private async describePortraitEvents(
    userId: bigint,
    teamIds: bigint[],
    rows: {
      id: bigint;
      type: string;
      refType: string | null;
      refId: bigint | null;
      createdAt: Date;
    }[],
  ): Promise<ProfilePortraitEvent[]> {
    const idsOf = (refType: string) =>
      rows.flatMap((row) =>
        row.refType === refType && row.refId ? [row.refId] : [],
      );

    const taskIds = idsOf('task');
    const milestoneIds = idsOf('milestone');
    const literatureIds = idsOf('literature');
    const meetingIds = idsOf('meeting');
    const achievementIds = idsOf('achievement');
    const messageIds = idsOf('message');

    const teamScope = { teamId: { in: teamIds }, deleted: 0 };
    const [tasks, milestones, literatures, meetings, achievements, messages] =
      await Promise.all([
        taskIds.length
          ? this.prisma.task.findMany({
              where: { id: { in: taskIds }, deleted: 0, project: teamScope },
              select: { id: true, title: true, projectId: true },
            })
          : [],
        milestoneIds.length
          ? this.prisma.milestone.findMany({
              where: {
                id: { in: milestoneIds },
                deleted: 0,
                project: teamScope,
              },
              select: { id: true, name: true, projectId: true },
            })
          : [],
        literatureIds.length
          ? this.prisma.literature.findMany({
              where: { id: { in: literatureIds }, ...teamScope },
              select: { id: true, title: true, projectId: true },
            })
          : [],
        meetingIds.length
          ? this.prisma.meeting.findMany({
              where: { id: { in: meetingIds }, deleted: 0, project: teamScope },
              select: { id: true, title: true, projectId: true },
            })
          : [],
        achievementIds.length
          ? this.prisma.achievement.findMany({
              where: {
                id: { in: achievementIds },
                deleted: 0,
                project: teamScope,
              },
              select: { id: true, title: true, projectId: true },
            })
          : [],
        messageIds.length
          ? this.prisma.message.findMany({
              where: { id: { in: messageIds }, deleted: 0, senderId: userId },
              select: {
                id: true,
                conversation: { select: { refType: true, refId: true } },
              },
            })
          : [],
      ]);

    // 讨论区消息指向任务：把任务标题借过来
    const messageTaskIds = messages.flatMap((message) =>
      message.conversation.refType === 'task' &&
      message.conversation.refId !== null
        ? [message.conversation.refId]
        : [],
    );
    const messageTasks = messageTaskIds.length
      ? await this.prisma.task.findMany({
          where: { id: { in: messageTaskIds }, deleted: 0, project: teamScope },
          select: { id: true, title: true, projectId: true },
        })
      : [];

    const titles = new Map<
      string,
      { title: string; projectId: bigint | null }
    >();
    const add = (
      kind: string,
      list: { id: bigint; title: string; projectId: bigint | null }[],
    ) => {
      for (const row of list) {
        titles.set(`${kind}/${row.id}`, {
          title: row.title,
          projectId: row.projectId,
        });
      }
    };
    add('task', tasks);
    add(
      'milestone',
      milestones.map(({ name, ...row }) => ({ ...row, title: name })),
    );
    add('literature', literatures);
    add('meeting', meetings);
    add('achievement', achievements);
    add('task', messageTasks);
    for (const message of messages) {
      const task = titles.get(`task/${message.conversation.refId}`);
      if (task) titles.set(`message/${message.id}`, task);
    }

    const projectIds = [
      ...new Set(
        [...titles.values()]
          .map((item) => item.projectId)
          .filter((id): id is bigint => id !== null)
          .map(String),
      ),
    ].map((id) => BigInt(id));
    const projects = projectIds.length
      ? await this.prisma.project.findMany({
          where: { id: { in: projectIds }, deleted: 0 },
          select: { id: true, name: true },
        })
      : [];
    const projectNames = new Map(
      projects.map((project) => [String(project.id), project.name] as const),
    );

    return rows.map((row) => {
      const source = titles.get(`${row.refType}/${row.refId}`);
      const dimension = DIMENSIONS.find((d) => d.types.includes(row.type));
      return {
        at: formatDateTime(row.createdAt),
        type: row.type,
        dimension: dimension?.key ?? null,
        title: source?.title ?? '',
        projectName:
          source?.projectId === null || source?.projectId === undefined
            ? ''
            : (projectNames.get(String(source.projectId)) ?? ''),
      };
    });
  }

  /**
   * 画像可见度归一（脏数据按最严格口径）。
   *
   * 为什么不 throw：这是展示型板块，库里一个非法值不该让整页 500，
   * 按 hidden 处理（最保守）比按 full 处理安全。
   */
  private portraitVisibilityOf(
    raw: string | null | undefined,
  ): ProfilePortraitVisibility {
    const value = (raw ?? 'full') as ProfilePortraitVisibility;
    return PROFILE_PORTRAIT_VISIBILITIES.includes(value) ? value : 'hidden';
  }

  /**
   * 个人画像板块（2026-12-19）。
   *
   * 三档可见度**只约束他人视角**：
   *   - 本人：恒为 full，不受设置影响（与 profile_show_* 规则一致）；
   *   - full：日粒度方格 + 数字 + 方向标签明细；
   *   - coarse：同样的方格形状，但不给 count / 六维拆分 / 统计数字 / 标签明细；
   *   - hidden：返回 null，调用方不写 portrait 字段。
   */
  private async buildProfilePortrait(
    userId: bigint,
    isSelf: boolean,
    rawVisibility: string | null | undefined,
  ): Promise<ProfileSectionPortrait | null> {
    const visibility = isSelf
      ? 'full'
      : this.portraitVisibilityOf(rawVisibility);
    if (visibility === 'hidden') {
      return null;
    }
    const detailed = visibility === 'full';

    // 窗口：53 周 × 7 天 = 371 格，起点对齐到周一，保证第一列是完整的一周。
    const todayText = beijingToday();
    const todayStart = beijingDayRange(todayText)!.start.getTime();
    // 星期必须按「北京当天」的日历日期算：todayStart 是北京零点（前一日 16:00 UTC），
    // 直接对它取 getUTCDay() 得到的是昨天的星期，会让起点整体错一天。
    const weekday = new Date(`${todayText}T00:00:00Z`).getUTCDay(); // 0=周日
    const weekStartOffset = (weekday + 6) % 7; // 0=周一
    const lastMonday = todayStart - weekStartOffset * 86_400_000;
    const firstMonday = lastMonday - 52 * 7 * 86_400_000;
    const dayCount = Math.round((todayStart - firstMonday) / 86_400_000) + 1;

    const memberships = await this.prisma.teamMember.findMany({
      where: { userId, deleted: 0, team: { deleted: 0 } },
      select: { teamId: true },
    });
    const teamIds = [...new Set(memberships.map((m) => m.teamId))];

    // 读取上限与 buildProfileStats 同口径（最近 20000 条）
    const logs = teamIds.length
      ? await this.prisma.activityLog.findMany({
          where: {
            userId,
            teamId: { in: teamIds },
            createdAt: { gte: new Date(firstMonday) },
          },
          select: { createdAt: true, type: true },
          orderBy: { createdAt: 'desc' },
          take: 20000,
        })
      : [];

    // 按北京时间自然日分桶
    const byDay = new Map<
      string,
      { total: number; counts: Map<string, number> }
    >();
    for (const row of logs) {
      const date = formatDateTime(row.createdAt).slice(0, 10);
      const bucket = byDay.get(date) ?? {
        total: 0,
        counts: new Map<string, number>(),
      };
      bucket.total += 1;
      const dimension = DIMENSIONS.find((d) => d.types.includes(row.type));
      if (dimension) {
        bucket.counts.set(
          dimension.key,
          (bucket.counts.get(dimension.key) ?? 0) + 1,
        );
      }
      byDay.set(date, bucket);
    }

    // 连续活跃天数：从今天（今天没动静则从昨天）往回数
    const dayText = (offset: number) =>
      formatDateTime(todayStart - offset * 86_400_000).slice(0, 10);
    let streak = 0;
    let cursor = byDay.has(dayText(0)) ? 0 : byDay.has(dayText(1)) ? 1 : -1;
    while (cursor >= 0 && byDay.has(dayText(cursor))) {
      streak += 1;
      cursor += 1;
    }

    const counts = [...byDay.values()].map((bucket) => bucket.total);
    const maxCount = counts.length ? Math.max(...counts) : 0;
    // 相对分档：非零值至少 1 档，按最大值四等分
    const levelOf = (count: number): number => {
      if (count <= 0) return 0;
      if (maxCount <= 4) return Math.min(4, count);
      return Math.max(1, Math.ceil((count / maxCount) * 4));
    };

    const days: ProfilePortraitDay[] = [];
    const months: { column: number; label: string }[] = [];
    let lastMonth = '';
    // 固定 371 格：本周剩余的日子（未来）补 0，保证网格是完整矩形
    for (let i = 0; i < 53 * 7; i++) {
      const date = formatDateTime(firstMonday + i * 86_400_000).slice(0, 10);
      const bucket = i < dayCount ? byDay.get(date) : undefined;
      const count = bucket?.total ?? 0;
      days.push({
        date,
        level: levelOf(count),
        ...(detailed ? { count } : {}),
        ...(detailed && bucket
          ? { counts: Object.fromEntries(bucket.counts) }
          : {}),
      });
      // 月份标签：每列（周一）跨月时打标
      if (i % 7 === 0) {
        const month = date.slice(0, 7);
        if (month !== lastMonth) {
          months.push({
            column: i / 7,
            label: `${Number(date.slice(5, 7))}月`,
          });
          lastMonth = month;
        }
      }
    }

    // 方向标签：我的文献标签 + 我勾选的（已选排前）
    const [tagGroups, selectedRows] = await this.loadTagData(userId);
    const selectedSet = new Set(selectedRows);
    const tagCountByTag = new Map(
      tagGroups.map((row) => [row.tag, row.count] as const),
    );
    const tags: ProfilePortraitTag[] = detailed
      ? [...new Set([...selectedSet, ...tagCountByTag.keys()])]
          .map((tag) => ({
            tag,
            count: tagCountByTag.get(tag) ?? 0,
            selected: selectedSet.has(tag),
          }))
          .sort((a, b) => {
            if (a.selected !== b.selected) return a.selected ? -1 : 1;
            return b.count - a.count;
          })
          .slice(0, PROFILE_TAG_MAX)
      : [];

    let bestDay: { date: string; count: number } | undefined;
    if (detailed) {
      for (const [date, bucket] of byDay) {
        if (!bestDay || bucket.total > bestDay.count) {
          bestDay = { date, count: bucket.total };
        }
      }
    }

    return {
      mode: detailed ? 'full' : 'coarse',
      days,
      months,
      tags,
      ...(detailed
        ? {
            totalEvents: logs.length,
            activeDays: byDay.size,
            streak,
            ...(bestDay ? { bestDay } : {}),
          }
        : {}),
    };
  }

  /**
   * 我的文献标签计数 + 已勾选的展示标签（按 sort_order）。
   *
   * 标签只统计**本人上传、未删除、且在未解散课题组内**的文献，
   * 与主页其他板块的可见性口径保持一致。
   */
  private async loadTagData(
    userId: bigint,
  ): Promise<[{ tag: string; count: number }[], string[]]> {
    const [tagGroups, selectedRows] = await Promise.all([
      this.prisma.literatureTag.groupBy({
        by: ['tag'],
        where: {
          deleted: 0,
          literature: { deleted: 0, uploaderId: userId, team: { deleted: 0 } },
        },
        _count: { _all: true },
        orderBy: { _count: { tag: 'desc' } },
      }),
      this.prisma.userProfileTag.findMany({
        where: { userId, deleted: 0 },
        select: { tag: true },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return [
      tagGroups.map((row) => ({ tag: row.tag, count: row._count._all })),
      selectedRows.map((row) => row.tag),
    ];
  }

  /** 标签候选：文献标签 + 预设清单 + 已勾选 + 默认值（本人设置面板用） */
  async getProfileTagCandidates(userId: string): Promise<ProfileTagCandidates> {
    const [available, selected] = await this.loadTagData(BigInt(userId));
    // 预设清单：已在我的文献标签里的不重复列出（避免同一标签出现两次）
    const mine = new Set(available.map((row) => row.tag));
    return {
      available,
      presets: PRESET_RESEARCH_TAGS.filter((tag) => !mine.has(tag)),
      selected,
      defaults: available.slice(0, 6).map((row) => row.tag),
    };
  }

  /**
   * 保存展示标签（全量覆盖，幂等）。
   *
   * 覆盖语义：先软删全部旧行，再按新顺序 upsert。
   * 唯一键是 (user_id, tag)，所以「删掉又加回来」必须走 upsert 而不是 create，
   * 否则软删过的行会撞唯一键。
   */
  async updateProfileTags(
    userId: string,
    tags: string[],
  ): Promise<ProfileTagCandidates> {
    const id = BigInt(userId);
    // 去空白、去重、保序
    const normalized = [
      ...new Set(tags.map((tag) => tag.trim()).filter(Boolean)),
    ];
    if (normalized.length > PROFILE_TAG_MAX) {
      throw BizException.param(`最多展示 ${PROFILE_TAG_MAX} 个标签`);
    }
    // 自定义标签也要有长度上限（VARCHAR(50)），超长在写库前先拦掉
    const tooLong = normalized.find(
      (tag) => tag.length > PROFILE_TAG_LENGTH_MAX,
    );
    if (tooLong !== undefined) {
      throw BizException.param(
        `单个标签最长 ${PROFILE_TAG_LENGTH_MAX} 个字符：${tooLong}`,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.userProfileTag.updateMany({
        where: { userId: id, deleted: 0 },
        data: { deleted: 1 },
      });
      for (const [index, tag] of normalized.entries()) {
        await tx.userProfileTag.upsert({
          where: { userId_tag: { userId: id, tag } },
          create: { userId: id, tag, sortOrder: index },
          update: { deleted: 0, sortOrder: index },
        });
      }
    });

    return this.getProfileTagCandidates(userId);
  }

  // ================================================================ 内部

  /**
   * 主页可见范围档位判定（线③ E-3；主页与板块共用）。
   *
   * private / 脏数据 → 403「该用户的主页不可见」；
   * friends 且非好友 → 403「该用户的主页仅好友可见」。
   */
  private async assertProfileVisible(
    viewerId: string,
    user: User,
  ): Promise<void> {
    const viewer = BigInt(viewerId);
    if (viewer === user.id) return;

    const visibility = user.profileVisibility as ProfileVisibility;
    // 脏数据兜底：不在取值域内时按最严格口径处理
    if (!PROFILE_VISIBILITIES.includes(visibility)) {
      throw BizException.forbidden('该用户的主页不可见');
    }
    if (visibility === 'private') {
      throw BizException.forbidden('该用户的主页不可见');
    }
    if (visibility === 'friends') {
      const friends = await areFriends(this.prisma, viewer, user.id);
      if (!friends) {
        throw BizException.forbidden('该用户的主页仅好友可见');
      }
    }
  }

  /** 组装"给查看者看的"主页：先判可见范围，再算关系 */
  private async buildViewForViewer(
    viewerId: string,
    user: User,
  ): Promise<UserProfileView> {
    const viewer = BigInt(viewerId);
    const isSelf = viewer === user.id;

    await this.assertProfileVisible(viewerId, user);

    const relation = await this.relationBetween(viewer, user.id);
    // Issue #79：无关用户字段收敛——仅本人/好友/同有效课题组拿完整资料，
    // 其余陌生登录用户只保留基础身份字段（防自增 id 枚举读走 bio/注册时间）
    const isFriend = relation === 'friends';
    const sharesTeam =
      !isSelf && !isFriend
        ? await this.sharesActiveTeam(viewer, user.id)
        : false;
    const exposure: 'full' | 'limited' =
      isSelf || isFriend || sharesTeam ? 'full' : 'limited';
    return this.toProfileView(user, { relation, isSelf }, exposure);
  }

  /**
   * 两个用户是否同处至少一个**有效**（未解散）课题组。
   *
   * 只在「非本人且非好友」时调用；已软删的 team_member 行与
   * 已解散（team.deleted=1）的组都不算同组。
   */
  private async sharesActiveTeam(
    viewerId: bigint,
    targetId: bigint,
  ): Promise<boolean> {
    const targetTeams = await this.prisma.teamMember.findMany({
      where: { userId: targetId, deleted: 0 },
      select: { teamId: true },
    });
    if (targetTeams.length === 0) {
      return false;
    }
    const shared = await this.prisma.teamMember.findFirst({
      where: {
        userId: viewerId,
        deleted: 0,
        team: { deleted: 0 },
        teamId: { in: targetTeams.map((row) => row.teamId) },
      },
      select: { id: true },
    });
    return shared !== null;
  }

  /**
   * 计算「我与对方」的关系。
   *
   * 与 friendship-access 的状态机一致：
   *   - accepted（任一方向）→ friends；
   *   - pending 且我是 requester → pending_sent；
   *   - pending 且我是 addressee → pending_received；
   *   - 否则 none。
   */
  private async relationBetween(
    viewerId: bigint,
    targetId: bigint,
  ): Promise<UserRelation> {
    const rows = await this.prisma.friendship.findMany({
      where: {
        deleted: 0,
        OR: [
          { requesterId: viewerId, addresseeId: targetId },
          { requesterId: targetId, addresseeId: viewerId },
        ],
      },
      select: { requesterId: true, addresseeId: true, status: true },
    });

    if (rows.length === 0) return 'none';
    if (rows.some((row) => row.status === 'accepted')) return 'friends';

    const pending = rows.find((row) => row.status === 'pending');
    if (!pending) return 'none';
    return pending.requesterId === viewerId
      ? 'pending_sent'
      : 'pending_received';
  }

  /** 把用户行转成对外视图；exposure=limited 时收敛掉 bio/注册时间/可见范围（Issue #79） */
  private toProfileView(
    user: User,
    extra: { relation: UserRelation; isSelf: boolean },
    exposure: 'full' | 'limited' = 'full',
  ): UserProfileView {
    return {
      id: toIdString(user.id),
      // 登录名与板块开关只在「看自己」时返回（评审意见 C2② / Issue #132）
      ...(extra.isSelf
        ? {
            username: user.username,
            profileShowTeams: user.profileShowTeams === 0 ? 0 : 1,
            profileShowAchievements: user.profileShowAchievements === 0 ? 0 : 1,
            profileShowStats: user.profileShowStats === 0 ? 0 : 1,
            profilePortraitVisibility: this.portraitVisibilityOf(
              user.profilePortraitVisibility,
            ),
          }
        : {}),
      nickname: user.nickname,
      avatar: user.avatar,
      publicUid: user.publicUid ?? '',
      ...(exposure === 'full'
        ? {
            bio: user.bio,
            profileVisibility: (user.profileVisibility ??
              'public') as ProfileVisibility,
            createdAt: formatDateTime(user.createdAt),
          }
        : {}),
      relation: extra.relation,
      isSelf: extra.isSelf,
    };
  }

  /** 板块：加入的课题组（未解散组，沿用 myTeams 口径） */
  private async buildProfileTeams(
    userId: bigint,
  ): Promise<ProfileSectionTeam[]> {
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId, deleted: 0, team: { deleted: 0 } },
      include: { team: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((row) => ({
      id: toIdString(row.team.id),
      name: row.team.name,
      role: row.role,
      joinedAt: formatDateTime(row.createdAt),
    }));
  }

  /**
   * 板块：取得的成果（按 achievement_member 参与人归属）。
   *
   * 过滤：achievement.deleted=0、project.deleted=0、project.team.deleted=0、
   * approvalStatus 仅 none/approved（与 docs/03 计分口径一致）；
   * 取 createdAt desc 最近 10 条 + 总数；不返回 contributionNote。
   */
  private async buildProfileAchievements(
    userId: bigint,
  ): Promise<ProfileSectionAchievements> {
    const where: Prisma.AchievementWhereInput = {
      deleted: 0,
      approvalStatus: { in: ['none', 'approved'] },
      project: { deleted: 0, team: { deleted: 0 } },
      members: { some: { userId, deleted: 0 } },
    };
    const [total, rows] = await Promise.all([
      this.prisma.achievement.count({ where }),
      this.prisma.achievement.findMany({
        where,
        select: {
          id: true,
          title: true,
          type: true,
          approvalStatus: true,
          createdAt: true,
          project: { select: { name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 10,
      }),
    ]);
    return {
      total,
      list: rows.map((row) => ({
        id: toIdString(row.id),
        title: row.title,
        type: row.type,
        projectName: row.project.name,
        approvalStatus: row.approvalStatus,
        createdAt: formatDateTime(row.createdAt),
      })),
    };
  }

  /**
   * 板块：参与足迹（轻量版，Issue #132）。
   *
   * 口径：activity_log 按用户跨组聚合的原始计数——总事件数、总活跃天数、
   * 六维分类计数（docs/03）、按课题组计数（仅未解散组）；只呈现过程，
   * 不打分不归一化。完整热力图 / 时间线由 #131 交付后在本板块内升级。
   */
  private async buildProfileStats(
    userId: bigint,
  ): Promise<ProfileSectionStats> {
    const activeTeams = await this.prisma.team.findMany({
      where: { deleted: 0 },
      select: { id: true, name: true },
    });
    const teamIds = activeTeams.map((team) => team.id);
    if (teamIds.length === 0) {
      return {
        totalEvents: 0,
        activeDays: 0,
        dimensions: DIMENSIONS.map((dimension) => ({
          key: dimension.key,
          label: dimension.label,
          count: 0,
        })),
        teams: [],
      };
    }

    const where = { userId, teamId: { in: teamIds } };
    const [grouped, logs] = await Promise.all([
      this.prisma.activityLog.groupBy({
        by: ['teamId', 'type'],
        where,
        _count: { _all: true },
      }),
      this.prisma.activityLog.findMany({
        where,
        select: { createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 20000,
      }),
    ]);

    let totalEvents = 0;
    const dimensionCounts = new Map<string, number>();
    const teamCounts = new Map<string, number>();
    for (const row of grouped) {
      const count = row._count._all;
      totalEvents += count;
      const teamKey = row.teamId.toString();
      teamCounts.set(teamKey, (teamCounts.get(teamKey) ?? 0) + count);
      const dimension = DIMENSIONS.find((item) =>
        item.types.includes(row.type),
      );
      if (dimension) {
        dimensionCounts.set(
          dimension.key,
          (dimensionCounts.get(dimension.key) ?? 0) + count,
        );
      }
    }

    // 活跃天数：按北京时间自然日去重（数据量小，内存去重即可）
    const activeDaySet = new Set<string>();
    for (const row of logs) {
      const day = formatDateTime(row.createdAt).slice(0, 10);
      if (day) {
        activeDaySet.add(day);
      }
    }

    const teamNameById = new Map(
      activeTeams.map((team) => [team.id.toString(), team.name]),
    );
    const teams = Array.from(teamCounts.entries())
      .map(([teamId, count]) => ({
        name: teamNameById.get(teamId) ?? '',
        count,
      }))
      .filter((item) => item.name !== '');

    return {
      totalEvents,
      activeDays: activeDaySet.size,
      dimensions: DIMENSIONS.map((dimension) => ({
        key: dimension.key,
        label: dimension.label,
        count: dimensionCounts.get(dimension.key) ?? 0,
      })),
      teams,
    };
  }

  /** 校验 id 形态并查找未删除用户 */
  private async findActiveUser(userId: string): Promise<User> {
    if (!/^\d+$/.test(userId)) {
      throw BizException.unauthorized();
    }
    const user = await this.prisma.user.findFirst({
      where: { id: BigInt(userId), deleted: 0 },
    });
    if (!user) {
      throw BizException.unauthorized('账号不存在或已被删除');
    }
    return user;
  }

  /**
   * 为用户分配 UID（注册时调用）。
   *
   * 冲突时重试：10 位数字空间有 100 亿，随机命中概率极低，
   * 但唯一索引是硬约束，必须处理冲突而不是让它抛 500。
   */
  async allocatePublicUid(): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = generatePublicUid();
      const exists = await this.prisma.user.findFirst({
        where: { publicUid: candidate },
        select: { id: true },
      });
      if (!exists) {
        return candidate;
      }
    }
    throw BizException.internal('UID 分配失败，请重试');
  }

  /**
   * 确保用户有 UID（懒分配）。
   *
   * 存量用户的 `public_uid` 是 NULL——迁移脚本**故意不回填**
   * （用 id 回填等于让 UID 等于自增 id，照样可枚举，与引入 UID 的理由矛盾，
   * 见评审意见 C2①）。改为在用户**首次经过任一返回本人信息的接口**时随机分配：
   * `/auth/me`（启动路径）、`/users/me`（个人主页）、登录与注册。
   *
   * 顺带解决了「迁移已执行、部署未上线期间注册的用户没有 UID」的问题：
   * 这类用户同样走这里补分配。
   *
   * **为什么启动路径也必须分配**（评审意见 R1）：
   * 早期实现只在 `/users/me` 分配，导致存量用户必须亲自点开「个人主页」
   * 才拿到 UID。在那之前，别人既加不了他（好友申请按 UID 找人）、
   * 也发不了私信（私信同样按 UID 找人），而他自己在好友页看到的却是
   * 「我的 UID：未分配」——等于上线即不可用。故 `/auth/me` 等返回本人信息
   * 的路径都要补一次分配。
   *
   * 唯一索引 `uk_user_public_uid` 是硬约束，撞号就重试。
   * 并发下用 `updateMany({ where: { id, publicUid: null } })` 落库：
   * 先写的生效，后写的更新 0 行并重新读取，
   * **不会**出现「后写覆盖先写」导致 UID 被改掉的情况。
   *
   * @returns 该用户当前的 UID（已有则原样返回；分配失败返回空串）
   */
  async ensurePublicUid(userId: bigint): Promise<string> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deleted: 0 },
      select: { publicUid: true },
    });
    if (!user) {
      return ''; // 用户不存在
    }
    if (user.publicUid) {
      return user.publicUid; // 已有 UID，无需分配
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = generatePublicUid();
      const exists = await this.prisma.user.findFirst({
        where: { publicUid: candidate },
        select: { id: true },
      });
      if (exists) {
        continue; // 撞号，换一个
      }
      try {
        // 条件更新：只有 UID 仍为空时才写入
        // （并发下另一个请求可能已经分配好了，此时 updated.count 为 0）
        const updated = await this.prisma.user.updateMany({
          where: { id: userId, publicUid: null },
          data: { publicUid: candidate },
        });
        if (updated.count > 0) {
          return candidate; // 分配成功
        }
        // count 为 0 → 已被并发分配，重新读一次拿到对方分配的 UID
        const fresh = await this.prisma.user.findFirst({
          where: { id: userId, deleted: 0 },
          select: { publicUid: true },
        });
        return fresh?.publicUid ?? '';
      } catch (err) {
        // 并发下可能撞唯一索引（P2002），重试即可；
        // 其他错误（账号被删等）直接放弃，UID 只是展示用的标识，不该让主页打不开
        if (!isUniqueViolation(err)) {
          return '';
        }
      }
    }
    return '';
  }
}
