import { computed, ref } from 'vue'
import {
  ACTIVITY_DAILY_LIMIT,
  ACTIVITY_WEIGHT,
  DEMO_MEMBERS,
  DEMO_TODAY,
  analyze,
  buildContext,
  createSeedEvents,
  newestFirst,
  type ActivityType,
  type DemoEvent,
  type DimensionKey
} from './participation'

export interface ActionDef {
  type: ActivityType
  label: string
  weight: number
  limit?: number
}

/** 首屏「记一次」可触发的行为，顺序按权重从高到低 */
export const ACTIONS: ActionDef[] = [
  { type: 'task_done', label: '完成任务', weight: 3.0 },
  { type: 'task_create', label: '新建任务', weight: 3.0 },
  { type: 'achievement_submit', label: '登记成果', weight: 3.0 },
  { type: 'milestone_done', label: '达成里程碑', weight: 2.5 },
  { type: 'meeting_attend', label: '参加会议', weight: 1.5 },
  { type: 'literature_upload', label: '上传文献', weight: 1.0, limit: 5 },
  { type: 'literature_read', label: '文献已读', weight: 1.0, limit: 5 },
  { type: 'comment_create', label: '发表评论', weight: 0.5, limit: 10 }
]

interface PoolItem {
  refId: string
  title: string
}

/**
 * 每种行为对应的业务对象。固定 id 的对象再次操作会命中「同一对象只计一次」；
 * 上传文献、评论、登记成果每次都是新对象，用来演示单日上限与审批门控。
 */
const POOLS: Record<ActivityType, PoolItem[]> = {
  task_done: [
    { refId: '0143', title: '补充对比实验' },
    { refId: '0137', title: '量化方案选型' },
    { refId: '0141', title: '论文初稿' },
    { refId: '0134', title: '剪枝策略对比实验' }
  ],
  task_create: [
    { refId: '', title: '整理实验记录' },
    { refId: '', title: '更新文献笔记' },
    { refId: '', title: '准备组会幻灯片' }
  ],
  achievement_submit: [
    { refId: '', title: '阶段性技术报告' },
    { refId: '', title: '实验数据集说明' }
  ],
  milestone_done: [{ refId: '03', title: '端侧部署验证' }],
  meeting_create: [{ refId: '', title: '第 11 次组会' }],
  meeting_attend: [{ refId: '10', title: '第 10 次组会' }],
  literature_upload: [
    { refId: '', title: '面向边缘设备的检测头设计' },
    { refId: '', title: '端侧模型部署实践' }
  ],
  literature_read: [
    { refId: '0211', title: '检测小模型综述' },
    { refId: '0198', title: '端侧推理的延迟-精度权衡' },
    { refId: '0201', title: '轻量骨干网络剪枝方法比较' },
    { refId: '0207', title: '面向边缘设备的量化综述' }
  ],
  comment_create: [{ refId: '', title: '任务评论' }]
}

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

export function useParticipationDemo() {
  const events = ref<DemoEvent[]>(createSeedEvents())
  const selectedId = ref(DEMO_MEMBERS[0].userId)
  /** 演示时钟：从演示日 15:20 起每记一次走几秒 */
  let clock = 15 * 3600 + 20 * 60
  let cursor: Partial<Record<ActivityType, number>> = {}
  let freshSeq = 0
  /** 每次都产生新对象的行为，id 从这里顺延 */
  const nextRef: Partial<Record<ActivityType, number>> = {
    task_create: 146,
    achievement_submit: 90,
    meeting_create: 10,
    literature_upload: 216,
    comment_create: 5300
  }

  const evaluated = computed(() => analyze(events.value, DEMO_MEMBERS, buildContext(events.value)))
  const result = computed(() => evaluated.value.analysis)
  const selected = computed(
    () => result.value.members.find((m) => m.userId === selectedId.value) ?? result.value.members[0]
  )
  /** 首屏流水：最新 8 条，带是否计入的判定结果 */
  const recent = computed(() => [...evaluated.value.details].sort(newestFirst).slice(0, 8))

  /** 当前成员「今天」已计入的某类行为次数 */
  const countedToday = (type: ActivityType): number =>
    evaluated.value.details.filter(
      (d) =>
        d.userId === selectedId.value && d.type === type && d.counted && d.at.startsWith(DEMO_TODAY)
    ).length

  function stamp(): string {
    clock += 7
    const p = (n: number) => String(n).padStart(2, '0')
    const h = Math.floor(clock / 3600)
    const m = Math.floor((clock % 3600) / 60)
    const s = clock % 60
    return `${DEMO_TODAY} ${p(h)}:${p(m)}:${p(s)}`
  }

  /** 记一次协作行为，返回新落下的流水 */
  function act(type: ActivityType): DemoEvent {
    const pool = POOLS[type]
    const index = cursor[type] ?? 0
    cursor = { ...cursor, [type]: (index + 1) % pool.length }
    const item = pool[index]
    let refId = item.refId
    if (!refId) {
      const next = (nextRef[type] ?? 0) + 1
      nextRef[type] = next
      refId = String(next).padStart(4, '0')
    }
    const row: DemoEvent = {
      id: `fresh-${++freshSeq}`,
      userId: selectedId.value,
      type,
      refType: REF_TYPE[type],
      refId,
      title: item.title,
      at: stamp(),
      weight: ACTIVITY_WEIGHT[type],
      approval: type === 'achievement_submit' ? 'pending' : undefined,
      fresh: true
    }
    events.value.push(row)
    return row
  }

  /** 业务回退（如任务退回未完成）：权重归零，历史行保留 */
  function revoke(id: string): void {
    const row = events.value.find((e) => e.id === id)
    if (row) row.weight = 0
  }

  /** 审批通过后成果才计入 */
  function approve(id: string): void {
    const row = events.value.find((e) => e.id === id)
    if (row) row.approval = 'approved'
  }

  /** 某成员在某维度上的流水明细，最新在前 */
  function drill(userId: string, dimension: DimensionKey) {
    return evaluated.value.details
      .filter((d) => d.userId === userId && d.dimension === dimension)
      .reverse()
      .slice(0, 6)
  }

  return {
    events,
    selectedId,
    result,
    selected,
    recent,
    countedToday,
    act,
    revoke,
    approve,
    drill,
    limitOf: (type: ActivityType) => ACTIVITY_DAILY_LIMIT[type]
  }
}
