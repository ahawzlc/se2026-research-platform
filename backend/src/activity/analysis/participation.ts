import {
  ACTIVITY_DAILY_LIMIT,
  ACTIVITY_DEFAULT_WEIGHT,
  ActivityTypeValue,
} from '../activity.constants';
import { formatDateTime } from '../../common/datetime';

export const MODEL_VERSION = 'participation-v1.1-snapshot';
export const SAMPLE_THRESHOLD = 20;
export const LOG_LIMIT = 50000;
export const DISCLAIMER =
  '本图表反映成员在平台内的协作行为分布，仅作团队过程参考，不构成科研贡献评价。';
export const DIMENSIONS = [
  {
    key: 'task',
    label: '任务推进',
    types: ['task_create', 'task_done'],
    ref: 'task',
  },
  {
    key: 'achievement',
    label: '成果沉淀',
    types: ['achievement_submit'],
    ref: 'achievement',
  },
  {
    key: 'milestone',
    label: '里程碑达成',
    types: ['milestone_done'],
    ref: 'milestone',
  },
  {
    key: 'meeting',
    label: '会议参与',
    types: ['meeting_create', 'meeting_attend'],
    ref: 'meeting',
  },
  {
    key: 'literature',
    label: '文献工作',
    types: ['literature_upload', 'literature_read'],
    ref: 'literature',
  },
  {
    key: 'discussion',
    label: '讨论互动',
    types: ['comment_create'],
    ref: 'message',
  },
];
export interface ActivityRow {
  id: bigint;
  userId: bigint;
  type: string;
  refType: string | null;
  refId: bigint | null;
  weight: { toString(): string };
  createdAt: Date;
}
export interface Member {
  userId: string;
  nickname: string;
}

/** 由已转换为北京时间的日期取所在周的周一。 */
export function weekOf(dateText: string): string {
  const date = new Date(`${dateText.slice(0, 10)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/** 输入须为同一团队、当前有效成员的流水，按发生时间/id 稳定排序。 */
export function evaluateActivities(
  rows: ActivityRow[],
  doneTasks: Set<string>,
  comments: Set<string>,
  // 卡 A-3：achievement refId → 审批状态。缺省空 Map（历史调用方 / 测试）＝全部计入
  achievements: Map<string, string> = new Map(),
) {
  const seen = new Set<string>();
  const daily = new Map<string, number>();
  return rows.map((row) => {
    const userId = String(row.userId);
    const dimension = DIMENSIONS.find((d) => d.types.includes(row.type));
    const originalWeight = row.weight.toString();
    let reason = 'counted';
    const key = JSON.stringify([
      userId,
      row.type,
      row.refType,
      String(row.refId),
    ]);
    const createdAt = formatDateTime(row.createdAt);
    const dayKey = `${userId}/${row.type}/${createdAt.slice(0, 10)}`;
    if (!dimension) reason = 'unknown_type';
    else if (
      row.refId === null ||
      row.refId <= 0n ||
      row.refType !== dimension.ref
    )
      reason = 'invalid_ref';
    // 业务撤销会把权重置零，撤销行不能占用去重键或每日额度。
    else if (Number(originalWeight) <= 0) reason = 'revoked';
    else if (seen.has(key)) reason = 'duplicate';
    else {
      seen.add(key);
      if (row.type === 'task_done' && !doneTasks.has(String(row.refId)))
        reason = 'inactive_task';
      else if (
        row.type === 'comment_create' &&
        !comments.has(`${row.refId}/${userId}`)
      )
        reason = 'invalid_comment';
      // 卡 A-3：成果只有「从未走审批（none，含历史老成果）」或「已通过」才计入，
      // 待审核与已驳回不计分；查不到的成果 id 保持原有行为（计入）
      else if (row.type === 'achievement_submit') {
        const approvalStatus = achievements.get(String(row.refId));
        if (approvalStatus === 'pending') reason = 'approval_pending';
        else if (approvalStatus === 'rejected') reason = 'approval_rejected';
      } else {
        const count = daily.get(dayKey) ?? 0;
        const limit = ACTIVITY_DAILY_LIMIT[row.type as ActivityTypeValue];
        if (limit !== undefined && count >= limit) reason = 'daily_limit';
        else daily.set(dayKey, count + 1);
      }
    }
    return {
      id: String(row.id),
      userId,
      type: row.type,
      refType: row.refType,
      refId: row.refId === null ? null : String(row.refId),
      createdAt,
      dimension: dimension?.key ?? null,
      originalWeight,
      counted: reason === 'counted',
      reason,
      countedWeight:
        reason === 'counted'
          ? ACTIVITY_DEFAULT_WEIGHT[row.type as ActivityTypeValue]
          : 0,
    };
  });
}

/** 个人协作足迹的单日条目（docs/03 第十一节） */
export interface FootprintDay {
  date: string;
  counts: Record<string, number>;
  total: number;
}

/**
 * 把 evaluateActivities 的明细按北京时间自然日分桶（docs/03 第十一节）。
 *
 * 只统计 counted 的有效行为；日期取明细 createdAt（已是北京时间）的前 10 位。
 * 返回按日期升序，且只含有有效行为的日期；counts 固定输出六个维度键（键序同 DIMENSIONS）。
 */
export function bucketByDay(
  details: ReturnType<typeof evaluateActivities>,
): FootprintDay[] {
  const days = new Map<string, number[]>();
  for (const detail of details) {
    if (!detail.counted || detail.dimension === null) continue;
    const date = detail.createdAt.slice(0, 10);
    const counts = days.get(date) ?? DIMENSIONS.map(() => 0);
    const index = DIMENSIONS.findIndex((d) => d.key === detail.dimension);
    counts[index]++;
    days.set(date, counts);
  }
  return [...days.keys()].sort().map((date) => {
    const counts = days.get(date)!;
    return {
      date,
      counts: Object.fromEntries(DIMENSIONS.map((d, i) => [d.key, counts[i]])),
      total: counts.reduce((sum, count) => sum + count, 0),
    };
  });
}

export function analyze(
  rows: ActivityRow[],
  members: Member[],
  doneTasks: Set<string>,
  comments: Set<string>,
  // 卡 A-3：成果审批状态表（refId → none / pending / approved / rejected）
  achievements: Map<string, string> = new Map(),
) {
  const details = evaluateActivities(rows, doneTasks, comments, achievements);
  const counted = details.filter((d) => d.counted);
  const raw = new Map<string, number>();
  const active = new Set<string>();
  const weeks = new Map<
    string,
    { weekStart: string; count: number; weight: number }
  >();
  for (const detail of counted) {
    const key = `${detail.userId}/${detail.dimension}`;
    raw.set(key, (raw.get(key) ?? 0) + detail.countedWeight);
    active.add(detail.userId);
    // 这里的日期已是北京时间墙钟；UTC 运算仅用于求同一日历的周一。
    const weekStart = weekOf(detail.createdAt);
    const week = weeks.get(weekStart) ?? { weekStart, count: 0, weight: 0 };
    week.count++;
    week.weight += detail.countedWeight;
    weeks.set(weekStart, week);
  }
  const dimensions = DIMENSIONS.map((d) => ({
    key: d.key,
    label: d.label,
    weight: ACTIVITY_DEFAULT_WEIGHT[d.types[0] as ActivityTypeValue],
    max: members.reduce(
      (max, m) => Math.max(max, raw.get(`${m.userId}/${d.key}`) ?? 0),
      0,
    ),
  }));
  const denominator = dimensions.reduce((sum, d) => sum + d.weight, 0);
  return {
    modelVersion: MODEL_VERSION,
    disclaimer: DISCLAIMER,
    hasData: counted.length > 0,
    memberCount: members.length,
    sampleSize: counted.length,
    sampleThreshold: SAMPLE_THRESHOLD,
    insufficientSample: counted.length < SAMPLE_THRESHOLD,
    dimensions,
    members:
      counted.length === 0
        ? []
        : members.map((member) => {
            const values = dimensions.map((d) => {
              const value = raw.get(`${member.userId}/${d.key}`) ?? 0;
              return {
                key: d.key,
                raw: value,
                normalized: d.max === 0 ? 0 : value / d.max,
              };
            });
            return {
              ...member,
              hasData: active.has(member.userId),
              index: active.has(member.userId)
                ? values.reduce(
                    (sum, v, i) => sum + v.normalized * dimensions[i].weight,
                    0,
                  ) / denominator
                : null,
              dimensions: values,
            };
          }),
    weekly: [...weeks.values()],
    details,
  };
}
