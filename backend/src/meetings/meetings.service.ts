import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ActivityService } from '../activity/activity.service';
import { ActivityType } from '../activity/activity.constants';
import { BizException } from '../common/result';
import {
  beijingDayRange,
  formatDateTime,
  toIdString,
} from '../common/datetime';
import {
  parseId,
  requireId,
  requireTeamMembership,
} from '../common/team-access';
import type { TeamMembership } from '../common/team-access';
import { deriveMeetingStatus } from '../common/meeting-status';
import type { CreateMeetingDto, UpdateMeetingDto } from './dto/meeting.dto';
import type { ListMeetingsQueryDto } from './dto/meeting-query.dto';

/** 参会人条目 */
export interface AttendeeItem {
  userId: string;
  username: string;
  nickname: string;
  avatar: string;
  email: string;
}

/** 对外暴露的会议条目（列表与详情共用） */
export interface MeetingItem {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  /** 北京时间 yyyy-MM-dd HH:mm:ss；未填时为空串 */
  heldAt: string;
  /** 实际结束时间；未手动结束时为空串。 */
  endedAt: string;
  /** 是否可由当前用户编辑、提前结束或删除。 */
  canManage: boolean;
  /** 手动结束优先，否则由开始时间和默认时长推导。 */
  status: 'upcoming' | 'ongoing' | 'ended' | 'unscheduled';
  location: string;
  content: string;
  attendees: AttendeeItem[];
  /**
   * 该会议讨论区的未读消息数（Issue #71 M-2）。
   *
   * 与消息页未读口径**完全一致**：按 conversation_member.last_read_at 算，
   * 自己发的消息不计未读。列表里一次批量聚合，不逐会议查（N+1）。
   */
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
}

/** 分页返回结构（docs/01 第四节） */
export interface PageData<T> {
  list: T[];
  total: number;
  page: number;
  size: number;
}

/** 参会人上限：组规模小，50 足够，防止一次请求塞爆 */
const MAX_ATTENDEES = 50;

/**
 * 会议服务（任务卡 C-2）。
 *
 * 约定：
 *   - 会议挂在项目下，读权限走「项目所属团队成员」，管理权限为创建人或组长/管理员；
 *   - 创建会议写 `meeting_create`（创建者，权重 1.5）；
 *   - 参会人各写一条 `meeting_attend`（权重 1.5），`recordOnce` 保证同一人同一会议只计一次；
 *   - 创建者若也在参会人列表里，两条埋点都写（创建 + 参会，语义不同）；
 *   - 删除会议**不撤销埋点**：会议创建是真实发生过的，逻辑删除后保留历史埋点更合理。
 */
@Injectable()
export class MeetingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
  ) {}

  /** 创建会议：同事务写 meeting + 参会人 + 埋点 */
  async create(userId: string, dto: CreateMeetingDto): Promise<MeetingItem> {
    const project = await this.requireProject(dto.projectId, userId);
    const heldAt = dto.heldAt ? toDate(dto.heldAt) : null;
    const attendeeIds = await this.validateAttendees(
      dto.attendeeIds,
      project.teamId,
    );

    const meeting = await this.prisma.$transaction(async (tx) => {
      const created = await tx.meeting.create({
        data: {
          projectId: project.id,
          title: dto.title,
          heldAt,
          creatorId: BigInt(userId),
          location: dto.location || null,
          content: dto.content || null,
        },
      });

      if (attendeeIds.length > 0) {
        await tx.meetingAttendee.createMany({
          data: attendeeIds.map((uid) => ({
            meetingId: created.id,
            userId: uid,
          })),
        });
      }

      // meeting_create：创建者一条
      await this.activity.recordInTransaction(tx, {
        userId,
        teamId: project.teamId,
        type: ActivityType.MEETING_CREATE,
        refType: 'meeting',
        refId: created.id,
      });

      // meeting_attend：每个参会人一条，同对象去重
      for (const attendeeId of attendeeIds) {
        await this.activity.recordOnce(tx, {
          userId: attendeeId,
          teamId: project.teamId,
          type: ActivityType.MEETING_ATTEND,
          refType: 'meeting',
          refId: created.id,
        });
      }

      return created;
    });

    return this.detail(userId, toIdString(meeting.id));
  }

  /** 会议列表：分页，按项目过滤，仅返回本课题组可见的会议 */
  async list(
    userId: string,
    query: ListMeetingsQueryDto,
  ): Promise<PageData<MeetingItem>> {
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId: BigInt(userId), deleted: 0 },
      select: { teamId: true, role: true },
    });
    const roleByTeam = new Map(
      memberships.map((membership) => [membership.teamId, membership.role]),
    );
    const teamIds = [...roleByTeam.keys()];
    const page = query.page ?? 1;
    const size = query.size ?? 10;
    if (teamIds.length === 0) {
      return { list: [], total: 0, page, size };
    }

    const where: Prisma.MeetingWhereInput = {
      deleted: 0,
      project: { teamId: { in: teamIds }, deleted: 0 },
    };
    if (query.projectId) {
      const projectId = parseId(query.projectId);
      where.projectId = projectId === null ? BigInt(-1) : projectId;
    }
    // from/to 按北京时间自然日过滤 heldAt（docs/01 会议列表口径，含端点）
    if (query.from || query.to) {
      where.heldAt = this.heldAtRange(query.from, query.to);
    }
    const order = query.order ?? 'desc';

    const [total, rows] = await Promise.all([
      this.prisma.meeting.count({ where }),
      this.prisma.meeting.findMany({
        where,
        include: {
          project: { select: { name: true, teamId: true } },
          attendees: {
            where: { deleted: 0 },
            include: {
              user: {
                select: {
                  username: true,
                  nickname: true,
                  avatar: true,
                  email: true,
                },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
        // MySQL 里 DESC 排序时 NULL 排最后，未填时间的会议排在最后（ASC 时排最前）
        orderBy: [{ heldAt: order }, { id: order }],
        skip: (page - 1) * size,
        take: size,
      }),
    ]);

    const items = rows.map((row) =>
      this.toItem(
        row,
        this.canManageMeeting(
          row.creatorId,
          userId,
          roleByTeam.get(row.project.teamId),
        ),
      ),
    );
    // 未读角标（Issue #71 M-2）：一次批量聚合，避免逐会议查（N+1）
    await this.fillUnreadCounts(userId, items);

    return {
      list: items,
      total,
      page,
      size,
    };
  }

  /**
   * 批量补齐会议的讨论区未读数（Issue #71 M-2）。
   *
   * 未读口径与消息页完全一致：按 conversation_member.last_read_at 算，
   * 会议讨论区（conversation.type='meeting'，ref 指向 meeting）。
   *
   * **为什么不能逐会议 count**：列表一页最多 100 场，逐场查就是 100 次 count。
   * 这里先一次查出「我参与的会议讨论区 + 我的已读位点」，再**一次**把
   * 这些会话的消息按 created_at 分组统计，最后在内存里对位——
   * 查询次数与会议数无关。
   */
  private async fillUnreadCounts(
    userId: string,
    items: MeetingItem[],
  ): Promise<void> {
    if (items.length === 0) return;

    const meetingIds = items.map((item) => BigInt(item.id));
    const currentUserId = BigInt(userId);

    // 1. 查这些会议对应的讨论区会话 + 我的已读位点
    //
    // 这里**不能**再用 `members.some` 限定会话：conversation_member 行
    // 是「第一次进讨论区」才建的，没打开过讨论区的组员会被整段过滤掉，
    // 永远看不到未读角标（#108 D4）。可见范围由 list() 的
    // `project.teamId in teamIds` 保证，不会越权看到别的组的会议。
    const conversations = await this.prisma.conversation.findMany({
      where: {
        type: 'meeting',
        deleted: 0,
        refId: { in: meetingIds },
      },
      select: {
        id: true,
        refId: true,
        members: {
          where: { userId: currentUserId, deleted: 0 },
          select: { lastReadAt: true },
        },
      },
    });
    if (conversations.length === 0) return;

    const conversationIds = conversations.map((c) => c.id);
    const lastReadByConversation = new Map(
      conversations.map((c) => [c.id, c.members[0]?.lastReadAt ?? null]),
    );

    // 2. 一次把全部会话的消息拉出来（只要时间戳，不要正文）
    //
    // 自己发的消息不算未读：DB 层先用 senderId 排除，
    // 内存层再兜一层（老查询 / mock 不带 senderId 时不影响）。
    const messages = await this.prisma.message.findMany({
      where: {
        conversationId: { in: conversationIds },
        deleted: 0,
        senderId: { not: currentUserId },
      },
      select: { conversationId: true, createdAt: true, senderId: true },
    });

    // 3. 内存里按会话分组计数（避免逐会话 count 的 N+1）
    const unreadByConversation = new Map<string, number>();
    for (const msg of messages ?? []) {
      const senderId = msg.senderId as bigint | null | undefined;
      if (
        senderId !== undefined &&
        senderId !== null &&
        senderId === currentUserId
      ) {
        continue;
      }
      const key = msg.conversationId.toString();
      const lastReadAt = lastReadByConversation.get(msg.conversationId) ?? null;
      if (lastReadAt && msg.createdAt <= lastReadAt) continue;
      unreadByConversation.set(key, (unreadByConversation.get(key) ?? 0) + 1);
    }

    // 4. 对位到会议
    for (const conv of conversations) {
      if (conv.refId === null) continue;
      const count = unreadByConversation.get(conv.id.toString()) ?? 0;
      const item = items.find((i) => i.id === conv.refId!.toString());
      if (item) item.unreadCount = count;
    }
  }

  /** 会议详情 */
  /** 会议详情 */
  async detail(userId: string, idParam: string): Promise<MeetingItem> {
    const { meeting, membership } = await this.requireMeeting(idParam, userId);
    const row = await this.prisma.meeting.findFirst({
      where: { id: meeting.id, deleted: 0 },
      include: {
        project: { select: { name: true } },
        attendees: {
          where: { deleted: 0 },
          include: {
            user: {
              select: {
                username: true,
                nickname: true,
                avatar: true,
                email: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!row) {
      throw BizException.notFound('会议不存在');
    }
    return this.toItem(
      row,
      this.canManageMeeting(row.creatorId, userId, membership.role),
    );
  }

  /** 更新会议：基本信息 + 参会人全量替换 */
  async update(
    userId: string,
    idParam: string,
    dto: UpdateMeetingDto,
  ): Promise<MeetingItem> {
    const { meeting, project, membership } = await this.requireMeeting(
      idParam,
      userId,
    );
    this.assertCanManageMeeting(meeting.creatorId, userId, membership);

    const heldAt =
      dto.heldAt !== undefined
        ? dto.heldAt
          ? toDate(dto.heldAt)
          : null
        : undefined;

    await this.prisma.$transaction(async (tx) => {
      await tx.meeting.update({
        where: { id: meeting.id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(heldAt !== undefined ? { heldAt } : {}),
          ...(dto.location !== undefined
            ? { location: dto.location || null }
            : {}),
          ...(dto.content !== undefined
            ? { content: dto.content || null }
            : {}),
        },
      });

      if (dto.attendeeIds !== undefined) {
        await this.syncAttendees(
          tx,
          meeting.id,
          project.teamId,
          dto.attendeeIds,
        );
      }
    });

    return this.detail(userId, idParam);
  }

  /** 逻辑删除会议；不撤销历史埋点（见类注释） */
  async remove(userId: string, idParam: string): Promise<void> {
    const { meeting, membership } = await this.requireMeeting(idParam, userId);
    this.assertCanManageMeeting(meeting.creatorId, userId, membership);
    await this.prisma.meeting.update({
      where: { id: meeting.id },
      data: { deleted: 1 },
    });
  }

  /** 提前结束会议；重复结束幂等，已自然结束的会议返回 409。 */
  async end(userId: string, idParam: string): Promise<MeetingItem> {
    const { meeting, membership } = await this.requireMeeting(idParam, userId);
    this.assertCanManageMeeting(meeting.creatorId, userId, membership);

    if (meeting.endedAt) {
      return this.detail(userId, idParam);
    }
    if (deriveMeetingStatus(meeting.heldAt) === 'ended') {
      throw BizException.conflict('会议已结束');
    }

    // ended_at 是 DATETIME(0)：MySQL 对亚秒部分四舍五入进位（xx.700 存成下一秒整），
    // 同请求内 detail() 复读时 endedAt 可能仍大于当前时刻、状态被误判回 upcoming；
    // 截断到整秒，保证落库值恒不晚于写入时刻（#115）。
    const endedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    const result = await this.prisma.meeting.updateMany({
      where: { id: meeting.id, deleted: 0, endedAt: null },
      data: { endedAt },
    });
    if (result.count === 0) {
      const current = await this.prisma.meeting.findFirst({
        where: { id: meeting.id, deleted: 0 },
        select: { endedAt: true },
      });
      if (!current) throw BizException.notFound('会议不存在');
      if (!current.endedAt) throw BizException.conflict('会议已结束');
    }
    return this.detail(userId, idParam);
  }

  // ---------------------------------------------------------------- 内部

  /**
   * 把 from/to（北京时间 yyyy-MM-dd）换成 heldAt 的查询区间。
   *
   * 一个北京自然日覆盖 [前一天 16:00 UTC, 当天 16:00 UTC)；from/to 都是含端点的闭区间。
   * 不存在的日期（如 2026-02-30）或 from 晚于 to 直接 400，不静默截成空列表。
   */
  private heldAtRange(
    fromParam?: string,
    toParam?: string,
  ): Prisma.DateTimeFilter {
    const from = fromParam ? beijingDayRange(fromParam) : null;
    const to = toParam ? beijingDayRange(toParam) : null;
    if ((fromParam && !from) || (toParam && !to)) {
      throw BizException.param('from/to 必须为有效的日期（yyyy-MM-dd）');
    }
    if (from && to && from.start.getTime() > to.start.getTime()) {
      throw BizException.param('from 不能晚于 to');
    }
    return {
      ...(from ? { gte: from.start } : {}),
      // end 是「下一自然日的起点」，用 lt 恰好把 to 当天整日包含进来
      ...(to ? { lt: to.end } : {}),
    };
  }

  /** 取会议并校验访问权限（红线 9） */
  private async requireMeeting(idParam: string, userId: string) {
    const id = parseId(idParam);
    if (id === null) {
      throw BizException.notFound('会议不存在');
    }
    const meeting = await this.prisma.meeting.findFirst({
      where: { id, deleted: 0 },
    });
    if (!meeting) {
      throw BizException.notFound('会议不存在');
    }
    const project = await this.prisma.project.findFirst({
      where: { id: meeting.projectId, deleted: 0 },
    });
    if (!project) {
      throw BizException.notFound('会议不存在');
    }
    const membership = await requireTeamMembership(
      this.prisma,
      project.teamId,
      userId,
    );
    return { meeting, project, membership };
  }

  private canManageMeeting(
    creatorId: bigint | null,
    userId: string,
    role: string | undefined,
  ): boolean {
    // 历史埋点无法回填创建人的会议 creatorId 留空，按卡面由全组管理。
    return (
      creatorId === null ||
      creatorId === BigInt(userId) ||
      role === 'owner' ||
      role === 'admin'
    );
  }

  private assertCanManageMeeting(
    creatorId: bigint | null,
    userId: string,
    membership: TeamMembership,
  ): void {
    if (!this.canManageMeeting(creatorId, userId, membership.role)) {
      throw BizException.forbidden('仅会议创建人或课题组组长/管理员可操作');
    }
  }

  /** 取项目并校验访问权限（会议创建时的入口） */
  private async requireProject(projectIdParam: string, userId: string) {
    const projectId = parseId(projectIdParam);
    if (projectId === null) {
      throw BizException.notFound('项目不存在');
    }
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, deleted: 0 },
    });
    if (!project) {
      throw BizException.notFound('项目不存在');
    }
    await requireTeamMembership(this.prisma, project.teamId, userId);
    return project;
  }

  /**
   * 校验参会人：必须是本课题组成员，去重，最多 MAX_ATTENDEES 人。
   * 返回去重后的 bigint 数组，保持原顺序。
   */
  private async validateAttendees(
    attendeeIds: string[] | undefined,
    teamId: bigint,
  ): Promise<bigint[]> {
    if (!attendeeIds || attendeeIds.length === 0) {
      return [];
    }
    // 去重 + 校验格式
    const seen = new Set<string>();
    const ids: bigint[] = [];
    for (const raw of attendeeIds) {
      const id = requireId(raw, 'attendeeIds 含非法 id');
      const key = id.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      ids.push(id);
    }
    if (ids.length > MAX_ATTENDEES) {
      throw BizException.param(`参会人最多 ${MAX_ATTENDEES} 人`);
    }
    // 校验都是本组成员
    const members = await this.prisma.teamMember.findMany({
      where: { teamId, userId: { in: ids }, deleted: 0 },
      select: { userId: true },
    });
    const validSet = new Set(members.map((m) => m.userId.toString()));
    for (const id of ids) {
      if (!validSet.has(id.toString())) {
        throw BizException.param('参会人必须是本课题组成员');
      }
    }
    return ids;
  }

  /**
   * 同步参会人：软删移除的、恢复软删的、新增的，并同步 meeting_attend 埋点。
   *
   * 唯一索引 uk_meeting_attendee(meeting_id, user_id) 不过滤软删行，
   * 所以「恢复」必须 update 原行而不是 create。
   *
   * meeting_attend 的撤销用 revoke（权重置 0），恢复时 recordOnce 会重新写一条
   * （因为 recordOnce 只认 weight > 0 的埋点），保证「撤销 → 再加入」能重新计分。
   */
  private async syncAttendees(
    tx: Prisma.TransactionClient,
    meetingId: bigint,
    teamId: bigint,
    attendeeIds: string[],
  ): Promise<void> {
    const nextIds = await this.validateAttendees(attendeeIds, teamId);
    const nextSet = new Set(nextIds.map((id) => id.toString()));

    const existing = await tx.meetingAttendee.findMany({
      where: { meetingId },
      select: { id: true, userId: true, deleted: true },
    });
    const existingMap = new Map(
      existing.map((row) => [row.userId.toString(), row]),
    );

    // 移除的：软删 + 撤销埋点
    for (const row of existing) {
      const userIdStr = row.userId.toString();
      if (row.deleted === 0 && !nextSet.has(userIdStr)) {
        await tx.meetingAttendee.update({
          where: { id: row.id },
          data: { deleted: 1 },
        });
        await this.activity.revoke(tx, {
          userId: userIdStr,
          type: ActivityType.MEETING_ATTEND,
          refType: 'meeting',
          refId: meetingId,
        });
      }
    }

    // 新增或恢复的：写 attendance + 写埋点
    for (const userId of nextIds) {
      const userIdStr = userId.toString();
      const row = existingMap.get(userIdStr);
      if (row) {
        if (row.deleted === 1) {
          await tx.meetingAttendee.update({
            where: { id: row.id },
            data: { deleted: 0 },
          });
          await this.activity.recordOnce(tx, {
            userId: userIdStr,
            teamId,
            type: ActivityType.MEETING_ATTEND,
            refType: 'meeting',
            refId: meetingId,
          });
        }
        // 已存在且未删的：不动
      } else {
        await tx.meetingAttendee.create({
          data: { meetingId, userId },
        });
        await this.activity.recordOnce(tx, {
          userId: userIdStr,
          teamId,
          type: ActivityType.MEETING_ATTEND,
          refType: 'meeting',
          refId: meetingId,
        });
      }
    }
  }

  private toItem(
    row: {
      id: bigint;
      projectId: bigint;
      title: string;
      heldAt: Date | null;
      endedAt: Date | null;
      creatorId: bigint | null;
      location: string | null;
      content: string | null;
      createdAt: Date;
      updatedAt: Date;
      project: { name: string; teamId?: bigint };
      attendees: {
        userId: bigint;
        user: {
          username: string;
          nickname: string;
          avatar: string;
          email: string;
        };
      }[];
    },
    canManage: boolean,
  ): MeetingItem {
    const status = deriveMeetingStatus(row.heldAt, new Date(), row.endedAt);
    return {
      id: toIdString(row.id),
      projectId: toIdString(row.projectId),
      projectName: row.project.name,
      title: row.title,
      heldAt: formatDateTime(row.heldAt),
      endedAt: formatDateTime(row.endedAt),
      canManage,
      status,
      location: row.location ?? '',
      content: row.content ?? '',
      attendees: row.attendees.map((a) => ({
        userId: toIdString(a.userId),
        username: a.user.username,
        nickname: a.user.nickname,
        avatar: a.user.avatar,
        email: a.user.email,
      })),
      // 未读数由 fillUnreadCounts 批量补齐（这里先给 0）
      unreadCount: 0,
      createdAt: formatDateTime(row.createdAt),
      updatedAt: formatDateTime(row.updatedAt),
    };
  }
}

/**
 * `yyyy-MM-dd HH:mm:ss`（北京时间）→ Date（UTC）。
 *
 * 手动拼接 `+08:00` 让 JS 明确按北京时间解析，避免 `new Date('2026-11-10 14:30:00')`
 * 在不同 Node 环境下被解释成本地时区的歧义。
 */
function toDate(value: string): Date {
  return new Date(value.replace(' ', 'T') + '+08:00');
}
