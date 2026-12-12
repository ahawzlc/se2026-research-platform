/**
 * 会议状态推导（线③ 卡 F-1 抽出为共享纯函数；V-3 支持提前结束）。
 *
 * 口径与 meetings.service 一致：手动结束时间优先；否则按「开始时间 + 默认 120 分钟」估算状态：
 *   - 空 `heldAt` → `unscheduled`（未排期）
 *   - `heldAt > now` → `upcoming`（未开始）
 *   - `heldAt <= now < heldAt + 120min` → `ongoing`（进行中）
 *   - 满 120 分钟 → `ended`（已结束）
 *
 * 为什么抽成共享函数：
 * F-1 的会议讨论区要判断「会议已结束 → 讨论区只读」，
 * 而会议列表/详情页也要显示同一个状态。
 * 两处各写一份必然漂移（改了一处忘了另一处），
 * 故统一放在这里，两边都引。
 */

/** 会议默认时长（分钟）：未手动结束时按此估算「已结束」 */
export const ONGOING_WINDOW_MINUTES = 120;

/** 会议状态取值 */
export type MeetingStatus = 'upcoming' | 'ongoing' | 'ended' | 'unscheduled';

/**
 * 按开始时间推导会议状态。
 *
 * @param heldAt 会议开始时间；null/undefined → `unscheduled`
 * @param now 参考时刻（默认取当前时间；测试可注入固定值）
 * @param endedAt 实际结束时间；不晚于 now 时立即视为 ended
 */
export function deriveMeetingStatus(
  heldAt: Date | null | undefined,
  now: Date = new Date(),
  endedAt?: Date | null,
): MeetingStatus {
  if (endedAt && endedAt.getTime() <= now.getTime()) {
    return 'ended';
  }
  if (!heldAt) {
    return 'unscheduled';
  }
  const startsAt = heldAt.getTime();
  const nowMs = now.getTime();
  if (startsAt > nowMs) {
    return 'upcoming';
  }
  if (nowMs < startsAt + ONGOING_WINDOW_MINUTES * 60_000) {
    return 'ongoing';
  }
  return 'ended';
}

/**
 * 会议是否已结束（讨论区只读判据）。
 *
 * 注意：没有开始时间且没有实际结束时间时不算已结束——
 * 未排期的会议照常可用讨论区；若显式写入 endedAt，则仍按实际结束处理。
 */
export function isMeetingEnded(
  heldAt: Date | null | undefined,
  now: Date = new Date(),
  endedAt?: Date | null,
): boolean {
  return deriveMeetingStatus(heldAt, now, endedAt) === 'ended';
}
