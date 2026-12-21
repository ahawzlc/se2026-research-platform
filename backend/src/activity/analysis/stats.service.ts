import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { BizException } from '../../common/result';
import {
  beijingDayRange,
  beijingToday,
  formatDateTime,
} from '../../common/datetime';
import {
  analyze,
  bucketByDay,
  DIMENSIONS,
  evaluateActivities,
  LOG_LIMIT,
  MODEL_VERSION,
  weekOf,
} from './participation';
import type { ActivityRow } from './participation';
import { activitySources } from './activity-sources';
import type { DetailsQuery } from './stats.query';

@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(userId: string, teamId: string) {
    return this.withTeam(userId, teamId, async (tx, id) => {
      const { rows, members, doneTasks, comments, achievements } =
        await this.snapshot(tx, id);
      const { details: _details, ...result } = analyze(
        rows,
        members,
        doneTasks,
        comments,
        achievements,
      );
      void _details;
      return { teamId, ...result };
    });
  }

  async details(userId: string, query: DetailsQuery) {
    const selectedUserId = query.userId ? this.id(query.userId) : undefined;
    const weekStart = query.weekStart;
    if (weekStart) {
      const date = new Date(`${weekStart}T00:00:00Z`);
      if (!Number.isFinite(date.getTime()) || weekOf(weekStart) !== weekStart)
        throw BizException.param('weekStart 必须为有效的周一日期');
    }
    return this.withTeam(userId, query.teamId, async (tx, id) => {
      const types = DIMENSIONS.find(
        (dimension) => dimension.key === query.dimension,
      )?.types;
      const { rows, doneTasks, comments, achievements } = await this.snapshot(
        tx,
        id,
        selectedUserId,
        types,
      );
      // 周过滤放在去重与限额之后，避免切换周重新计入更早的重复行为。
      const details = evaluateActivities(
        rows,
        doneTasks,
        comments,
        achievements,
      )
        .filter((event) => !weekStart || weekOf(event.createdAt) === weekStart)
        .reverse();
      const { page, size } = query;
      return {
        list: await activitySources(
          tx,
          id,
          details.slice((page - 1) * size, page * size),
        ),
        total: details.length,
        page,
        size,
      };
    });
  }

  private id(value: string) {
    if (
      !/^[1-9][0-9]{0,19}$/.test(value) ||
      BigInt(value) > 18446744073709551615n
    )
      throw BizException.param('id 超出有效范围');
    return BigInt(value);
  }

  private async withTeam<T>(
    userId: string,
    teamId: string,
    read: (tx: Prisma.TransactionClient, id: bigint) => Promise<T>,
  ) {
    const id = this.id(teamId);
    const caller = this.id(userId);
    // 同一响应内权限、成员与流水来自一致快照，避免边读边变造成明细对不上汇总。
    return this.prisma.$transaction(
      async (tx) => {
        const team = await tx.team.findFirst({
          where: { id, deleted: 0 },
          select: { id: true },
        });
        if (!team) throw BizException.notFound('课题组不存在');
        const membership = await tx.teamMember.findFirst({
          where: {
            teamId: id,
            userId: caller,
            deleted: 0,
            user: { deleted: 0 },
          },
          select: { id: true },
        });
        if (!membership)
          throw BizException.forbidden('仅本课题组成员可查看参与度');
        return read(tx, id);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private async snapshot(
    tx: Prisma.TransactionClient,
    id: bigint,
    selectedUserId?: bigint,
    types?: string[],
  ) {
    const members = await tx.teamMember.findMany({
      where: {
        teamId: id,
        deleted: 0,
        user: { deleted: 0 },
        ...(selectedUserId ? { userId: selectedUserId } : {}),
      },
      select: { userId: true, user: { select: { nickname: true } } },
      orderBy: { userId: 'asc' },
    });
    // activity_log 没有 deleted 字段；只读，不回写被过滤的原始记录。
    const rows = await tx.activityLog.findMany({
      where: {
        teamId: id,
        userId: { in: members.map((m) => m.userId) },
        ...(types ? { type: { in: types } } : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: LOG_LIMIT + 1,
    });
    if (rows.length > LOG_LIMIT)
      throw BizException.param('团队流水超过首版统计上限，请联系维护者');
    return {
      rows,
      members: members.map((m) => ({
        userId: String(m.userId),
        nickname: m.user.nickname,
      })),
      ...(await this.validitySets(tx, id, rows)),
    };
  }

  /**
   * 单个课题组的有效性集合（docs/03 第九节）：已完成任务、有效评论、成果审批状态。
   * rows 须为该组的流水；task_done 要求任务及项目均未删除且项目属于本组，
   * comment_create 要求消息有效、会话为未删除的 comment 会话，
   * 成果只按审批状态决定计不计分（删除成果本就不撤销埋点，不带 deleted 过滤）。
   */
  private async validitySets(
    tx: Prisma.TransactionClient,
    teamId: bigint,
    rows: ActivityRow[],
  ): Promise<{
    doneTasks: Set<string>;
    comments: Set<string>;
    achievements: Map<string, string>;
  }> {
    const taskIds = rows
      .filter(
        (r) =>
          r.type === 'task_done' && r.refType === 'task' && r.refId !== null,
      )
      .map((r) => r.refId!);
    const tasks = taskIds.length
      ? await tx.task.findMany({
          where: {
            id: { in: [...new Set(taskIds)] },
            deleted: 0,
            status: 'done',
            project: { teamId, deleted: 0 },
          },
          select: { id: true },
        })
      : [];
    const messageIds = rows
      .filter(
        (r) =>
          r.type === 'comment_create' &&
          r.refType === 'message' &&
          r.refId !== null,
      )
      .map((r) => r.refId!);
    const comments = messageIds.length
      ? await tx.message.findMany({
          where: {
            id: { in: [...new Set(messageIds)] },
            deleted: 0,
            conversation: { deleted: 0, type: 'comment' },
          },
          select: { id: true, senderId: true },
        })
      : [];
    const achievementIds = rows
      .filter(
        (r) =>
          r.type === 'achievement_submit' &&
          r.refType === 'achievement' &&
          r.refId !== null,
      )
      .map((r) => r.refId!);
    const achievements = achievementIds.length
      ? await tx.achievement.findMany({
          where: { id: { in: [...new Set(achievementIds)] } },
          select: { id: true, approvalStatus: true },
        })
      : [];
    return {
      doneTasks: new Set(tasks.map((task) => String(task.id))),
      comments: new Set(
        comments.map((message) => `${message.id}/${message.senderId}`),
      ),
      achievements: new Map(
        achievements.map((row) => [String(row.id), row.approvalStatus]),
      ),
    };
  }

  /**
   * 按人取某段时间内**有效**的事件（docs/03 口径，与 footprint 同源）。
   *
   * 逐组跑 evaluateActivities 的去重 / 有效性 / 每日限额，跨组互不占用额度；
   * 画像热力图与按日下钻都走这里，避免与 footprint 出现两套数字。
   */
  async countedEventsForUser(
    user: bigint,
    from: Date,
    to?: Date,
  ): Promise<ReturnType<typeof evaluateActivities>> {
    const caller = this.id(String(user));
    return this.prisma.$transaction(
      async (tx) => {
        const memberships = await tx.teamMember.findMany({
          where: { userId: caller, deleted: 0, team: { deleted: 0 } },
          select: { teamId: true },
        });
        const teamIds = [...new Set(memberships.map((m) => m.teamId))];
        if (teamIds.length === 0) return [];

        const rows = await tx.activityLog.findMany({
          where: {
            userId: caller,
            teamId: { in: teamIds },
            createdAt: to ? { gte: from, lt: to } : { gte: from },
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: LOG_LIMIT + 1,
        });
        if (rows.length > LOG_LIMIT)
          throw BizException.param('个人流水超过首版统计上限，请联系维护者');

        const byTeam = new Map<bigint, typeof rows>();
        for (const row of rows) {
          const bucket = byTeam.get(row.teamId);
          if (bucket) bucket.push(row);
          else byTeam.set(row.teamId, [row]);
        }
        const counted: ReturnType<typeof evaluateActivities> = [];
        for (const [teamId, teamRows] of byTeam) {
          const { doneTasks, comments, achievements } = await this.validitySets(
            tx,
            teamId,
            teamRows,
          );
          counted.push(
            ...evaluateActivities(
              teamRows,
              doneTasks,
              comments,
              achievements,
            ).filter((event) => event.counted),
          );
        }
        return counted;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /**
   * 个人协作足迹（docs/01 §七「个人协作足迹」、docs/03 §十一）：
   * 当前用户近 N 天每天各维度的有效行为数，跨本人仍在组的全部课题组。
   *
   * 每个课题组分别按 D-1 契约去重、判有效、计每日限额（去重键含课题组，
   * 跨组同一种行为互不占用），再合并为北京时间自然日计数；
   * 读取上限与 D-1 相同，超出明确 400，不截断。
   */
  async footprint(userId: string, days: number) {
    const caller = this.id(userId);
    return this.prisma.$transaction(
      async (tx) => {
        // 范围：目前仍在组内（成员行未删且课题组未删除）；已退出的组不再计入
        const memberships = await tx.teamMember.findMany({
          where: { userId: caller, deleted: 0, team: { deleted: 0 } },
          select: { teamId: true },
        });
        const teamIds = [...new Set(memberships.map((m) => m.teamId))];
        const to = beijingToday();
        // 起始日 = 今天往前推 days-1 天，窗口从该日的北京时间零点（含）开始
        const start =
          beijingDayRange(to)!.start.getTime() - (days - 1) * 86_400_000;
        const from = formatDateTime(start).slice(0, 10);
        // activity_log 没有 deleted 字段；只读，不回写被过滤的原始记录。
        const rows = teamIds.length
          ? await tx.activityLog.findMany({
              where: {
                teamId: { in: teamIds },
                userId: caller,
                createdAt: { gte: new Date(start) },
              },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              take: LOG_LIMIT + 1,
            })
          : [];
        if (rows.length > LOG_LIMIT)
          throw BizException.param('个人流水超过首版统计上限，请联系维护者');
        // 按组分桶后逐组判定有效性，再合并有效事件
        const byTeam = new Map<bigint, typeof rows>();
        for (const row of rows) {
          const bucket = byTeam.get(row.teamId);
          if (bucket) bucket.push(row);
          else byTeam.set(row.teamId, [row]);
        }
        const counted: ReturnType<typeof evaluateActivities> = [];
        for (const [teamId, teamRows] of byTeam) {
          const { doneTasks, comments, achievements } = await this.validitySets(
            tx,
            teamId,
            teamRows,
          );
          counted.push(
            ...evaluateActivities(
              teamRows,
              doneTasks,
              comments,
              achievements,
            ).filter((event) => event.counted),
          );
        }
        const list = bucketByDay(counted);
        return {
          modelVersion: MODEL_VERSION,
          days,
          from,
          to,
          total: counted.length,
          // totals 与 list 同源：把各日 counts 按维度累加，键与键序同 DIMENSIONS
          totals: Object.fromEntries(
            DIMENSIONS.map((d) => [
              d.key,
              list.reduce((sum, day) => sum + day.counts[d.key], 0),
            ]),
          ),
          list,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
