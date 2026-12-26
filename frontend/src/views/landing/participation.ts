/**
 * 对外首页演示用的参与度模型，不调用任何接口。
 *
 * 口径与 docs/03-贡献度口径说明.md、backend/src/activity/analysis/participation.ts 保持一致：
 * 六个维度各自加权求和 → 团队内按最大值归一化到 0–1 → 按维度权重汇总为综合参与指数。
 * 去重、撤销、单日上限、成果审批门控的判定顺序也照搬后端 evaluateActivities。
 */

export type DimensionKey =
  'task' | 'achievement' | 'milestone' | 'meeting' | 'literature' | 'discussion'

export type ActivityType =
  | 'task_create'
  | 'task_done'
  | 'achievement_submit'
  | 'milestone_done'
  | 'meeting_create'
  | 'meeting_attend'
  | 'literature_upload'
  | 'literature_read'
  | 'comment_create'

export type ExclusionReason =
  'revoked' | 'duplicate' | 'daily_limit' | 'approval_pending' | 'approval_rejected'

export interface DimensionDef {
  key: DimensionKey
  label: string
  /** 维度权重（取该维度第一种行为的权重，与后端一致） */
  weight: number
  /** 归入该维度的行为 */
  types: ActivityType[]
  /** 指示剂色相，仅用于试纸 pad */
  hue: string
  /** 口径表里的防刷与排除说明 */
  guard: string
}

export interface DemoEvent {
  id: string
  userId: string
  type: ActivityType
  refType: string
  refId: string
  title: string
  /** 北京时间 yyyy-MM-dd HH:mm:ss */
  at: string
  /** 0 表示业务上已撤销 */
  weight: number
  /** 仅成果：审批状态快照 */
  approval?: 'none' | 'pending' | 'approved' | 'rejected'
  /** 页面上刚记录的行，用于区分预置演示数据 */
  fresh?: boolean
}

export interface EvaluatedEvent extends DemoEvent {
  dimension: DimensionKey
  counted: boolean
  reason: ExclusionReason | null
  countedWeight: number
}

export interface MemberDef {
  userId: string
  name: string
  role: string
}

export interface MemberResult extends MemberDef {
  hasData: boolean
  /** 综合参与指数（0–100），无数据为 null */
  index: number | null
  dims: Record<DimensionKey, { raw: number; normalized: number }>
}

export interface Analysis {
  dimensions: { key: DimensionKey; label: string; weight: number; max: number }[]
  members: MemberResult[]
  /** 计入的事件数 */
  counted: number
}

/** 演示所用的「今天」，页面内所有时间都以它为准 */
export const DEMO_TODAY = '2026-11-26'

/** docs/03 规定的固定免责文案，不得改写 */
export const DISCLAIMER =
  '本图表反映成员在平台内的协作行为分布，仅作团队过程参考，不构成科研贡献评价。'

export const ACTIVITY_WEIGHT: Record<ActivityType, number> = {
  task_create: 3.0,
  task_done: 3.0,
  achievement_submit: 3.0,
  milestone_done: 2.5,
  meeting_create: 1.5,
  meeting_attend: 1.5,
  literature_upload: 1.0,
  literature_read: 1.0,
  comment_create: 0.5
}

/** 单日计入上限（按行为类型、按人） */
export const ACTIVITY_DAILY_LIMIT: Partial<Record<ActivityType, number>> = {
  comment_create: 10,
  literature_upload: 5,
  literature_read: 5
}

export const ACTIVITY_LABEL: Record<ActivityType, string> = {
  task_create: '新建任务',
  task_done: '完成任务',
  achievement_submit: '登记成果',
  milestone_done: '达成里程碑',
  meeting_create: '发起会议',
  meeting_attend: '参加会议',
  literature_upload: '上传文献',
  literature_read: '标记文献已读',
  comment_create: '发表评论'
}

export const EXCLUSION_LABEL: Record<ExclusionReason, string> = {
  revoked: '已撤销',
  duplicate: '同一对象只计一次',
  daily_limit: '超出单日上限',
  approval_pending: '成果待审批',
  approval_rejected: '成果被驳回'
}

export const DIMENSIONS: DimensionDef[] = [
  {
    key: 'task',
    label: '任务推进',
    weight: 3.0,
    types: ['task_create', 'task_done'],
    hue: '#d2452b',
    guard: '同一任务的同一种行为只计一次；任务退回未完成则撤销计入'
  },
  {
    key: 'achievement',
    label: '成果沉淀',
    weight: 3.0,
    types: ['achievement_submit'],
    hue: '#e17f22',
    guard: '待审批、被驳回的成果不计入'
  },
  {
    key: 'milestone',
    label: '里程碑达成',
    weight: 2.5,
    types: ['milestone_done'],
    hue: '#d9ad12',
    guard: '同一里程碑只计一次；取消完成则撤销计入'
  },
  {
    key: 'meeting',
    label: '会议参与',
    weight: 1.5,
    types: ['meeting_create', 'meeting_attend'],
    hue: '#2f8f57',
    guard: '同一会议只计一次；移出参会人则撤销计入'
  },
  {
    key: 'literature',
    label: '文献工作',
    weight: 1.0,
    types: ['literature_upload', 'literature_read'],
    hue: '#2a66b8',
    guard: '上传、已读各每日最多计 5 次'
  },
  {
    key: 'discussion',
    label: '讨论互动',
    weight: 0.5,
    types: ['comment_create'],
    hue: '#6b45a8',
    guard: '每日最多计 10 条；私信与讨论区消息不计入'
  }
]

export const DEMO_MEMBERS: MemberDef[] = [
  { userId: 'u1', name: '沈一舟', role: '组长' },
  { userId: 'u2', name: '林晚晴', role: '成员' },
  { userId: 'u3', name: '周屿', role: '管理员' },
  { userId: 'u4', name: '许知远', role: '成员' },
  { userId: 'u5', name: '郭清越', role: '成员' },
  { userId: 'u6', name: '唐乐瑶', role: '成员' }
]

const REF_TYPE: Record<ActivityType, string> = {
  task_create: 'task',
  task_done: 'task',
  achievement_submit: 'achievement',
  milestone_done: 'milestone',
  meeting_create: 'meeting',
  meeting_attend: 'meeting',
  literature_upload: 'literature',
  literature_read: 'literature',
  comment_create: 'message'
}

export const REF_PREFIX: Record<string, string> = {
  task: 'TSK',
  achievement: 'ACH',
  milestone: 'MS',
  meeting: 'MTG',
  literature: 'LT',
  message: 'MSG'
}

export function formatRef(e: Pick<DemoEvent, 'refType' | 'refId'>): string {
  const prefix = REF_PREFIX[e.refType] ?? ''
  return prefix ? `${prefix}-${e.refId}` : e.refId
}

export function dimensionOf(type: ActivityType): DimensionKey | null {
  return DIMENSIONS.find((d) => d.types.includes(type))?.key ?? null
}

let seq = 0

function ev(
  userId: string,
  type: ActivityType,
  refId: string,
  title: string,
  at: string,
  approval?: DemoEvent['approval']
): DemoEvent {
  seq += 1
  return {
    id: `e${String(seq).padStart(4, '0')}`,
    userId,
    type,
    refType: REF_TYPE[type],
    refId,
    title,
    at,
    weight: ACTIVITY_WEIGHT[type],
    approval
  }
}

/** 预置的演示流水（全部虚构） */
export function createSeedEvents(): DemoEvent[] {
  const rows: DemoEvent[] = [
    ev('u1', 'meeting_create', '05', '第 5 次组会', '2026-09-25 10:00:12'),
    ev('u1', 'meeting_attend', '05', '第 5 次组会', '2026-09-25 10:02:40'),
    ev('u1', 'milestone_done', '01', '文献调研完成', '2026-09-28 16:21:05'),
    ev('u3', 'meeting_create', '06', '第 6 次组会', '2026-10-16 10:00:09'),
    ev('u3', 'milestone_done', '02', '算法原型完成', '2026-10-26 18:40:33'),
    ev('u3', 'achievement_submit', '0077', '阶段性技术报告', '2026-10-28 09:12:20', 'none'),
    ev('u1', 'meeting_create', '08', '第 8 次组会', '2026-11-19 14:00:03'),
    ev('u1', 'achievement_submit', '0081', '软件著作权登记材料', '2026-11-23 20:15:48', 'pending'),
    ev('u2', 'literature_read', '0214', '端侧算子融合加速', '2026-11-25 09:41:17'),
    ev('u4', 'task_create', '0143', '补充对比实验', '2026-11-25 15:30:02'),
    // 演示日当天：首屏最新几条类型各异
    ev('u1', 'meeting_create', '10', '第 10 次组会', `${DEMO_TODAY} 09:30:00`),
    ev('u3', 'meeting_attend', '10', '第 10 次组会', `${DEMO_TODAY} 10:55:21`),
    ev('u1', 'comment_create', '5106', '任务评论', `${DEMO_TODAY} 11:20:44`),
    ev('u5', 'literature_upload', '0216', '端侧模型部署实践', `${DEMO_TODAY} 13:47:08`),
    ev('u2', 'task_done', '0139', '端侧延迟测量脚本', `${DEMO_TODAY} 14:02:36`)
  ]

  const tasks: [string, string, string][] = [
    ['0126', '数据集标注与清洗', '09-03'],
    ['0131', '基线模型复现', '09-10'],
    ['0134', '剪枝策略对比实验', '10-08'],
    ['0137', '量化方案选型', '10-20'],
    ['0139', '端侧延迟测量脚本', '10-27'],
    ['0141', '论文初稿', '11-03'],
    ['0142', '模型压缩综述', '11-05']
  ]
  const creators = ['u2', 'u1', 'u3', 'u1', 'u2', 'u1', 'u5']
  tasks.forEach(([id, title, date], i) => {
    rows.push(
      ev(
        creators[i],
        'task_create',
        id,
        title,
        `2026-${date} 10:${String(10 + i).padStart(2, '0')}:00`
      )
    )
  })
  const dones: [string, string, string][] = [
    ['u2', '0126', '2026-09-18 17:42:10'],
    ['u4', '0131', '2026-10-09 21:03:55']
  ]
  dones.forEach(([user, id, at]) => {
    const title = tasks.find((t) => t[0] === id)?.[1] ?? ''
    rows.push(ev(user, 'task_done', id, title, at))
  })

  const meetings: [string, string, string[]][] = [
    ['05', '09-25', ['u1', 'u2', 'u3', 'u4', 'u6']],
    ['06', '10-16', ['u1', 'u2', 'u3', 'u4', 'u5']],
    ['07', '10-30', ['u1', 'u3', 'u4', 'u5', 'u6']],
    ['08', '11-19', ['u1', 'u2', 'u3', 'u5']]
  ]
  meetings.forEach(([id, date, attendees]) => {
    attendees.forEach((user, i) => {
      if (id === '05' && user === 'u1') return
      rows.push(
        ev(user, 'meeting_attend', id, `第 ${Number(id)} 次组会`, `2026-${date} 10:0${i}:1${i}`)
      )
    })
  })

  // id、标题、上传人、上传日期、读者（依次在上传后 1–4 天标记已读）
  const literature: [string, string, string, string, string[]][] = [
    ['0198', '端侧推理的延迟-精度权衡', 'u1', '09-05', ['u2', 'u3', 'u4', 'u6']],
    ['0201', '轻量骨干网络剪枝方法比较', 'u2', '09-15', ['u1', 'u3', 'u5']],
    ['0207', '面向边缘设备的量化综述', 'u4', '10-14', ['u1', 'u2', 'u6']],
    ['0211', '检测小模型综述', 'u6', '11-02', ['u2', 'u3', 'u4']],
    ['0214', '端侧算子融合加速', 'u3', '11-18', ['u1', 'u2']]
  ]
  literature.forEach(([id, title, uploader, date, readers]) => {
    rows.push(ev(uploader, 'literature_upload', id, title, `2026-${date} 20:15:00`))
    readers.forEach((user, i) => {
      const day = new Date(
        Date.UTC(2026, Number(date.slice(0, 2)) - 1, Number(date.slice(3)) + 1 + i)
      )
      rows.push(
        ev(user, 'literature_read', id, title, `${day.toISOString().slice(0, 10)} 08:30:00`)
      )
    })
  })

  const comments: [string, string, string][] = [
    ['u2', '0134', '2026-10-11 14:20:08'],
    ['u4', '0134', '2026-10-13 09:05:41'],
    ['u3', '0137', '2026-10-31 19:58:12'],
    ['u1', '0139', '2026-11-12 11:12:11'],
    ['u6', '0141', '2026-11-16 16:46:39']
  ]
  comments.forEach(([user, , at], i) => {
    rows.push(ev(user, 'comment_create', String(5101 + i), '任务评论', at))
  })
  // 每位成员「今天」清晨已计入 7 条评论，便于现场演示单日上限
  DEMO_MEMBERS.forEach((m, mi) => {
    for (let i = 0; i < 7; i += 1) {
      const minute = String(5 + i * 4).padStart(2, '0')
      rows.push(
        ev(
          m.userId,
          'comment_create',
          String(5201 + mi * 10 + i),
          '任务评论',
          `${DEMO_TODAY} 08:${minute}:1${mi}`
        )
      )
    }
  })
  return rows
}

export interface EvalContext {
  /** 当前仍为「已完成」的任务 id */
  doneTasks: Set<string>
  /** 成果 id → 审批状态 */
  approvals: Map<string, 'none' | 'pending' | 'approved' | 'rejected'>
}

const byTime = (a: DemoEvent, b: DemoEvent) =>
  a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1

/** 流水按发生时间倒序，最新在前 */
export const newestFirst = (a: DemoEvent, b: DemoEvent) => byTime(b, a)

/** 与后端 evaluateActivities 同序的判定 */
export function evaluate(events: DemoEvent[], ctx: EvalContext): EvaluatedEvent[] {
  const seen = new Set<string>()
  const daily = new Map<string, number>()
  return [...events].sort(byTime).map((row) => {
    const dimension = dimensionOf(row.type)
    let reason: ExclusionReason | null = null
    const key = JSON.stringify([row.userId, row.type, row.refType, row.refId])
    if (row.weight <= 0) reason = 'revoked'
    else if (seen.has(key)) reason = 'duplicate'
    else {
      seen.add(key)
      if (row.type === 'achievement_submit') {
        const status = ctx.approvals.get(row.refId)
        if (status === 'pending') reason = 'approval_pending'
        else if (status === 'rejected') reason = 'approval_rejected'
      }
      if (!reason) {
        const dayKey = `${row.userId}/${row.type}/${row.at.slice(0, 10)}`
        const count = daily.get(dayKey) ?? 0
        const limit = ACTIVITY_DAILY_LIMIT[row.type]
        if (limit !== undefined && count >= limit) reason = 'daily_limit'
        else daily.set(dayKey, count + 1)
      }
    }
    return {
      ...row,
      dimension: dimension ?? 'discussion',
      counted: reason === null,
      reason,
      countedWeight: reason === null ? ACTIVITY_WEIGHT[row.type] : 0
    }
  })
}

export function buildContext(events: DemoEvent[]): EvalContext {
  const doneTasks = new Set<string>()
  const approvals = new Map<string, 'none' | 'pending' | 'approved' | 'rejected'>()
  for (const row of events) {
    if (row.type === 'task_done') {
      if (row.weight > 0) doneTasks.add(row.refId)
      else doneTasks.delete(row.refId)
    }
    if (row.type === 'achievement_submit' && row.approval) {
      approvals.set(row.refId, row.approval)
    }
  }
  return { doneTasks, approvals }
}

/** 与后端 analyze 一致：维度内求和 → 团队内最大值归一化 → 按维度权重加权平均 */
export function analyze(
  events: DemoEvent[],
  members: MemberDef[],
  ctx: EvalContext
): { analysis: Analysis; details: EvaluatedEvent[] } {
  const details = evaluate(events, ctx)
  const raw = new Map<string, number>()
  const active = new Set<string>()
  let counted = 0
  for (const d of details) {
    if (!d.counted) continue
    counted += 1
    const key = `${d.userId}/${d.dimension}`
    raw.set(key, (raw.get(key) ?? 0) + d.countedWeight)
    active.add(d.userId)
  }
  const dimensions = DIMENSIONS.map((d) => ({
    key: d.key,
    label: d.label,
    weight: d.weight,
    max: members.reduce((max, m) => Math.max(max, raw.get(`${m.userId}/${d.key}`) ?? 0), 0)
  }))
  const denominator = dimensions.reduce((sum, d) => sum + d.weight, 0)
  const memberResults: MemberResult[] = members.map((m) => {
    const dims = {} as MemberResult['dims']
    DIMENSIONS.forEach((d) => {
      const value = raw.get(`${m.userId}/${d.key}`) ?? 0
      const max = dimensions.find((x) => x.key === d.key)?.max ?? 0
      dims[d.key] = { raw: value, normalized: max === 0 ? 0 : value / max }
    })
    const hasData = active.has(m.userId)
    const index = hasData
      ? (DIMENSIONS.reduce((sum, d) => sum + dims[d.key].normalized * d.weight, 0) / denominator) *
        100
      : null
    return { ...m, hasData, index, dims }
  })
  return { analysis: { dimensions, members: memberResults, counted }, details }
}

/** 把指示剂色相与白纸混合，归一化值越高显色越深 */
export function padTint(hue: string, normalized: number): { bg: string; light: boolean } {
  const depth = 0.14 + 0.86 * Math.min(1, Math.max(0, normalized))
  const ch = (i: number) => Math.round(255 + (parseInt(hue.slice(i, i + 2), 16) - 255) * depth)
  const [r, g, b] = [ch(1), ch(3), ch(5)]
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  return {
    bg: `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`,
    light: luminance < 0.52
  }
}

export function formatNumber(value: number, digits = 2): string {
  return value.toFixed(digits)
}

/** 六个维度在图表里的颜色：落地页与 dashboard 共用 */
export const DIM_TINT: Record<DimensionKey, string> = {
  task: '#2563eb',
  achievement: '#fbbf24',
  milestone: '#fdba74',
  meeting: '#2dd4bf',
  literature: '#38bdf8',
  discussion: '#8b7cf6'
}
