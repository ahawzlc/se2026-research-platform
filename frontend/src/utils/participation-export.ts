import type { ParticipationEvent, ParticipationSummary } from '@/api/stats'

const BEIJING_TIME_ZONE = 'Asia/Shanghai'
const MARKDOWN_SPECIAL_CHARACTERS = new Set([
  '\\',
  '`',
  '*',
  '_',
  '{',
  '}',
  '[',
  ']',
  '(',
  ')',
  '#',
  '+',
  '.',
  '!',
  '|',
  '<',
  '>'
])

export interface BeijingWeekPeriod {
  weekStart: string
  weekEnd: string
}

export type WeeklyReportBlock =
  | { type: 'heading'; level: 1 | 2; text: string }
  | { type: 'paragraph' | 'quote'; text: string }
  | { type: 'list'; items: string[] }

const WEEKLY_GROUPS = [
  {
    title: '任务完成',
    types: { task_done: '完成任务' }
  },
  {
    title: '新增成果',
    types: { achievement_submit: '提交成果' }
  },
  {
    title: '会议',
    types: { meeting_create: '创建会议', meeting_attend: '参加会议' }
  },
  {
    title: '文献',
    types: { literature_upload: '登记文献', literature_read: '阅读文献' }
  },
  {
    title: '讨论',
    types: { comment_create: '参与业务讨论' }
  }
] as const

function formatBeijingDate(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BEIJING_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}`
}

/** 北京时间日历日，与浏览器或操作系统当前时区无关。 */
export function getBeijingDate(date = new Date()): string {
  return formatBeijingDate(date)
}

/** 周报周期按北京时间周一 00:00 到周日 23:59:59。 */
export function getBeijingWeekPeriod(date = new Date()): BeijingWeekPeriod {
  const [year, month, day] = formatBeijingDate(date).split('-').map(Number)
  const monday = new Date(Date.UTC(year, month - 1, day))
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  const sunday = new Date(monday)
  sunday.setUTCDate(sunday.getUTCDate() + 6)
  return {
    weekStart: monday.toISOString().slice(0, 10),
    weekEnd: sunday.toISOString().slice(0, 10)
  }
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10
}

function memberEventCount(
  member: ParticipationSummary['members'][number],
  summary: ParticipationSummary
): number {
  return summary.dimensions.reduce((count, dimension) => {
    if (dimension.weight <= 0) return count
    const raw = member.dimensions.find((item) => item.key === dimension.key)?.raw ?? 0
    // All event types in each current dimension share its configured weight.
    return count + Math.round(raw / dimension.weight)
  }, 0)
}

function escapeCsvCell(value: string | number): string {
  let text = String(value).replace(/\r\n?/g, '\n')
  if (/^[\t\r ]*[=+\-@]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

/** 导出当前累计快照；成员维度分按页面六维卡片的整数显示口径。 */
export function buildParticipationCsv(
  teamName: string,
  summary: ParticipationSummary,
  asOfDate = getBeijingDate()
): string {
  const dimensions = summary.dimensions
  const header = [
    '课题组',
    '统计周期',
    '成员',
    '有效行为数',
    '综合参与指数（0–100）',
    '排名',
    ...dimensions.map(({ label }) => `${label}分（0–100）`)
  ]
  const members = summary.hasData ? summary.members : []
  const ranked = members
    .filter((member) => member.hasData && member.index !== null)
    .map((member) => ({ member, score: roundOneDecimal((member.index ?? 0) * 100) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.member.nickname.localeCompare(b.member.nickname) ||
        a.member.userId.localeCompare(b.member.userId)
    )
  const ranks = new Map<string, number>()
  let previousScore: number | null = null
  let rank = 0
  ranked.forEach(({ member, score }, index) => {
    if (score !== previousScore) rank = index + 1
    ranks.set(member.userId, rank)
    previousScore = score
  })

  const rows = members.map((member) => [
    teamName,
    `全历史（截至 ${asOfDate}）`,
    member.nickname,
    memberEventCount(member, summary),
    member.index === null ? '' : roundOneDecimal(member.index * 100).toFixed(1),
    ranks.get(member.userId) ?? '',
    ...dimensions.map((dimension) => {
      const normalized =
        member.dimensions.find((item) => item.key === dimension.key)?.normalized ?? 0
      return Math.round(normalized * 100)
    })
  ])

  return `\uFEFF${[header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')}\r\n`
}

function markdownText(value: string): string {
  return Array.from(value.replace(/\r?\n/g, ' '))
    .map((character) => (MARKDOWN_SPECIAL_CHARACTERS.has(character) ? `\\${character}` : character))
    .join('')
}

function eventDescription(event: ParticipationEvent, typeLabel: string): string {
  const title = event.source?.title
  if (!title) return typeLabel
  return `${typeLabel}《${title}》`
}

/** 只收录统计服务已计入的事件；审批中的成果和私信不会出现在周报中。 */
export function buildWeeklyReportMarkdown(
  teamName: string,
  period: BeijingWeekPeriod,
  events: ParticipationEvent[],
  memberNames: ReadonlyMap<string, string>
): string {
  const counted = events
    .filter((event) => event.counted)
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  const includedIds = new Set(WEEKLY_GROUPS.flatMap((group) => Object.keys(group.types)))
  const reportable = counted.filter((event) => includedIds.has(event.type))
  const excludedAchievements = events.filter(
    (event) =>
      event.type === 'achievement_submit' &&
      (event.reason === 'approval_pending' || event.reason === 'approval_rejected')
  ).length
  const lines = [
    `# ${markdownText(teamName)} 本周参与度周报`,
    '',
    `- 统计周期（北京时间）：${period.weekStart} 至 ${period.weekEnd}`,
    `- 本周周报收录行为：${reportable.length} 条`,
    '',
    '> 本周报反映平台内协作行为，仅作团队过程参考，不构成科研贡献评价。',
    '> 本周报汇总任务完成、新增成果、会议、文献和业务讨论；任务创建与里程碑记录仍可在参与度明细查看。',
    '> 私信不计入参与度；讨论仅统计锚定业务对象的评论，不读取或导出私信内容。',
    '> 待审核或已驳回的成果不计入新增成果。',
    ''
  ]

  for (const group of WEEKLY_GROUPS) {
    const groupEvents = reportable.filter((event) => event.type in group.types)
    lines.push(`## ${group.title}（${groupEvents.length}）`, '')
    if (groupEvents.length === 0) {
      lines.push('- 本周暂无已计入记录。', '')
      continue
    }
    for (const event of groupEvents) {
      const name = markdownText(memberNames.get(event.userId) || `成员 ${event.userId}`)
      const typeLabels = group.types as Readonly<Record<string, string>>
      const description = markdownText(
        eventDescription(event, typeLabels[event.type] ?? event.type)
      )
      const time = markdownText(event.createdAt)
      lines.push(`- ${time} · ${name}：${description}（计入 ${event.countedWeight}）`)
    }
    lines.push('')
  }

  if (excludedAchievements > 0) {
    lines.push(`> 另有 ${excludedAchievements} 条待审核或已驳回成果记录未计入。`, '')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

/** 将本工具生成的标准 Markdown 转成安全的预览区块，Vue 插值会自动转义文本。 */
export function parseWeeklyReportPreview(markdown: string): WeeklyReportBlock[] {
  const blocks: WeeklyReportBlock[] = []
  let listItems: string[] = []
  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ type: 'list', items: listItems })
      listItems = []
    }
  }

  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^(#{1,2})\s+(.+)$/.exec(line)
    if (heading) {
      flushList()
      blocks.push({
        type: 'heading',
        level: heading[1].length as 1 | 2,
        text: unescapeMarkdown(heading[2])
      })
    } else if (line.startsWith('- ')) {
      listItems.push(unescapeMarkdown(line.slice(2)))
    } else if (line.startsWith('> ')) {
      flushList()
      blocks.push({ type: 'quote', text: unescapeMarkdown(line.slice(2)) })
    } else if (line.trim()) {
      flushList()
      blocks.push({ type: 'paragraph', text: unescapeMarkdown(line) })
    } else {
      flushList()
    }
  }
  flushList()
  return blocks
}

function unescapeMarkdown(value: string): string {
  return value.replace(/\\(.)/g, (match, character: string) =>
    MARKDOWN_SPECIAL_CHARACTERS.has(character) ? character : match
  )
}
