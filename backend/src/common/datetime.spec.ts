import {
  beijingDayRange,
  beijingToday,
  formatDate,
  formatDateTime,
  toIdString,
} from './datetime';

describe('北京时间自然日区间（会议列表 from/to 与统计足迹共用）', () => {
  it('自然日 D = [D-1 16:00 UTC, D 16:00 UTC)，两端口径与 docs/01 一致', () => {
    const range = beijingDayRange('2026-11-10');
    expect(range).not.toBeNull();
    // 北京时间 2026-11-10 00:00:00 = UTC 2026-11-09 16:00:00
    expect(range!.start.toISOString()).toBe('2026-11-09T16:00:00.000Z');
    expect(range!.end.toISOString()).toBe('2026-11-10T16:00:00.000Z');
  });

  it('不存在的日期与格式错误返回 null', () => {
    expect(beijingDayRange('2026-02-30')).toBeNull();
    expect(beijingDayRange('2026-13-01')).toBeNull();
    expect(beijingDayRange('2026-00-10')).toBeNull();
    expect(beijingDayRange('2026-11-00')).toBeNull();
    expect(beijingDayRange('2026-2-3')).toBeNull();
    expect(beijingDayRange('abc')).toBeNull();
  });

  it('闰年 2 月 29 日合法，平年非法', () => {
    expect(beijingDayRange('2028-02-29')).not.toBeNull();
    expect(beijingDayRange('2026-02-29')).toBeNull();
  });

  it('beijingToday 返回当前时刻的北京时间日期', () => {
    // UTC 2026-11-10 15:59 → 北京还是 11-10；再过 1 分钟进位到 11-11
    expect(beijingToday(new Date('2026-11-10T15:59:00Z'))).toBe('2026-11-10');
    expect(beijingToday(new Date('2026-11-10T16:00:00Z'))).toBe('2026-11-11');
  });
});

describe('时间格式化（按 docs/01 约定的北京时间）', () => {
  it('UTC 时间转成 yyyy-MM-dd HH:mm:ss（+8 小时）', () => {
    // 2026-10-15T09:53:10Z → 北京时间 17:53:10
    expect(formatDateTime(new Date('2026-10-15T09:53:10.429Z'))).toBe(
      '2026-10-15 17:53:10',
    );
  });

  it('跨日边界正确进位', () => {
    // 北京时间 2026-10-16 00:30:00
    expect(formatDateTime(new Date('2026-10-15T16:30:00.000Z'))).toBe(
      '2026-10-16 00:30:00',
    );
  });

  it('formatDate 只保留年月日，用于 DATE 类型字段', () => {
    expect(formatDate(new Date('2026-10-15T16:30:00.000Z'))).toBe('2026-10-16');
  });

  it('空值与非法值返回空字符串，不抛异常', () => {
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
    expect(formatDateTime('')).toBe('');
    expect(formatDateTime('not-a-date')).toBe('');
    expect(formatDate(null)).toBe('');
  });

  it('接受字符串与时间戳输入', () => {
    expect(formatDateTime('2026-10-15T09:53:10.000Z')).toBe(
      '2026-10-15 17:53:10',
    );
    expect(formatDateTime(Date.parse('2026-10-15T09:53:10.000Z'))).toBe(
      '2026-10-15 17:53:10',
    );
  });
});

describe('id 统一为字符串', () => {
  it('BigInt / number / string 都能转', () => {
    expect(toIdString(1n)).toBe('1');
    expect(toIdString(2)).toBe('2');
    expect(toIdString('3')).toBe('3');
  });

  it('空值返回空字符串', () => {
    expect(toIdString(null)).toBe('');
    expect(toIdString(undefined)).toBe('');
  });
});
