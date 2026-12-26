<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUpRight, Award, FolderKanban, Milestone, Stamp } from '@lucide/vue'
import AvatarStack from '@/components/glass/AvatarStack.vue'
import UserLink from '@/components/glass/UserLink.vue'
import IconTile from '@/components/glass/IconTile.vue'
import { ICONS } from '@/components/glass/icons'
import { DIM_TINT } from '@/views/landing/participation'
import { TINTS } from '@/shell/tints'
import { useScopeStore } from '@/store/scope'
import { useScope } from '@/shell/useScope'
import { achievementsApi, literaturesApi, meetingsApi, projectsApi, tasksApi } from '@/api'
import type { AchievementItem } from '@/api/achievements'
import type { LiteratureItem } from '@/api/literatures'
import type { MeetingItem } from '@/api/meetings'
import type { MilestoneItem } from '@/api/projects'
import type { TaskItem } from '@/api/tasks'
import { fetchParticipationDetails, type ParticipationEvent } from '@/api/stats'
import DashGreeting from './DashGreeting.vue'
import type { GreetAction, GreetStat } from './dash'
import { ACH_STATE, ACH_TYPE, projectChip, READ_STATE } from './dash'
import { bjDayShift, bjToday, dayLabel, dayName, dimOfEvent, hhmm, mdLabel } from './format'

// 项目 dashboard：三层里的第三层。任务、甘特、会议、成果、讨论都从这里进
const scope = useScopeStore()
const { projectId } = useScope()
const id = computed(() => projectId.value ?? '')
const project = computed(() => scope.projectById(id.value))
const owner = computed(() => (project.value ? scope.teamById(project.value.teamId) : null))
const tint = computed(() => (owner.value ? TINTS[owner.value.tint] : undefined))

const projectReady = ref(false) // store 加载完成（含「没有找到」判定）
const ready = ref(false) // 面板数据就绪
const tasks = ref<TaskItem[]>([])
const milestones = ref<MilestoneItem[]>([])
const achievements = ref<AchievementItem[]>([])
const literatures = ref<LiteratureItem[]>([])
const meetings = ref<MeetingItem[]>([])
const feed = ref<ParticipationEvent[]>([])
/** 项目成员：头像组与留痕的「谁」 */
const memberNicknames = ref<string[]>([])
const memberList = ref<{ userId: string; nickname: string }[]>([])
const nicknameOf = computed(() => {
  const map = new Map(memberList.value.map((member) => [member.userId, member.nickname]))
  return (userId: string, fallback: string): string => map.get(userId) ?? fallback
})

const isPending = computed(() => project.value?.approvalStatus === 'pending')
const isRejected = computed(() => project.value?.approvalStatus === 'rejected')
const chip = computed(() =>
  project.value ? projectChip(project.value) : { text: '', cls: 'gx-chip--neutral' }
)

/* ---- 任务分布：三列迷你看板，列数取项目统计，卡片取最新任务 ---- */
const columns = computed(() => [
  {
    key: 'todo',
    title: '待办',
    count: project.value?.taskTodo ?? 0,
    cards: tasks.value.filter((task) => task.status === 'todo').slice(0, 3)
  },
  {
    key: 'doing',
    title: '进行中',
    count: project.value?.taskDoing ?? 0,
    cards: tasks.value.filter((task) => task.status === 'doing').slice(0, 3)
  },
  {
    key: 'done',
    title: '已完成',
    count: project.value?.taskDone ?? 0,
    cards: tasks.value.filter((task) => task.status === 'done').slice(0, 3)
  }
])
const total = computed(() => project.value?.taskTotal ?? 0)

/* ---- 里程碑轨道：按截止日排开，第一个未完成的为「当前」 ---- */
const sortedMilestones = computed(() =>
  [...milestones.value].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'))
)
const doneCount = computed(
  () => sortedMilestones.value.filter((milestone) => milestone.status === 'done').length
)
const nextMilestone = computed(
  () => sortedMilestones.value.find((milestone) => milestone.status === 'pending') ?? null
)

/* 里程碑轨道：等距排开。日期从今年起顺推（后一个早于前一个就进下一年），用来推算「今天」落在哪两个里程碑之间 */
interface Stop {
  name: string
  state: 'done' | 'current' | 'next'
  dateLabel: string
  x: number
  date: Date | null
}
const today = new Date()
const track = computed<Stop[]>(() => {
  const list = sortedMilestones.value
  const firstPending = list.findIndex((milestone) => milestone.status === 'pending')
  let year = today.getFullYear()
  let previous: Date | null = null
  return list.map((milestone, index) => {
    const parts = milestone.dueDate.split('-')
    const month = Number(parts[1])
    const day = Number(parts[2])
    let date = month && day ? new Date(year, month - 1, day) : null
    if (date && previous && date < previous) {
      year += 1
      date = new Date(year, month - 1, day)
    }
    previous = date ?? previous
    return {
      name: milestone.name,
      state: milestone.status === 'done' ? 'done' : index === firstPending ? 'current' : 'next',
      dateLabel: mdLabel(milestone.dueDate),
      x: list.length > 1 ? (index / (list.length - 1)) * 100 : 0,
      date
    }
  })
})
const todayX = computed(() => {
  const stops = track.value
  for (let index = 0; index < stops.length - 1; index++) {
    const from = stops[index].date
    const to = stops[index + 1].date
    if (!from || !to || today < from || today > to) continue
    const ratio = (today.getTime() - from.getTime()) / (to.getTime() - from.getTime())
    return stops[index].x + ratio * (stops[index + 1].x - stops[index].x)
  }
  return null
})
const doneX = computed(
  () => [...track.value].reverse().find((stop) => stop.state === 'done')?.x ?? 0
)

const line = computed(() => {
  const current = project.value
  const team = owner.value
  if (!current || !team) return ''
  if (isPending.value) return `${team.name} · 审批通过后可创建任务与里程碑`
  if (isRejected.value) return `${team.name} · 立项审批未通过，重新提审后开始排期`
  if (current.status === 'finished') {
    return `${team.name} · ${current.taskDone} 项任务全部完成，${current.milestoneDone} 个里程碑已达成`
  }
  const next = nextMilestone.value
  const suffix = next ? ` · 下一个里程碑 ${next.name} ${mdLabel(next.dueDate)}` : ''
  return `${team.name} · 任务 ${current.taskDone}/${current.taskTotal}${suffix}`
})
const nextLine = computed(() => {
  const next = meetings.value[0]
  return next
    ? `${dayName(next.heldAt.slice(0, 10))} ${hhmm(next.heldAt)} · ${next.title}`
    : undefined
})
const actions = computed<GreetAction[]>(() => {
  if (isPending.value) {
    return [{ title: '审批进度', to: '/approvals?tab=outbox', icon: Stamp, primary: true }]
  }
  if (isRejected.value) {
    return [
      {
        title: '重新提审',
        to: `/projects?projectId=${id.value}`,
        icon: FolderKanban,
        primary: true
      }
    ]
  }
  return [
    {
      title: '打开看板',
      to: `/tasks?projectId=${id.value}`,
      icon: ICONS.SquareKanban,
      primary: true
    },
    { title: '上报成果', to: `/achievements?projectId=${id.value}`, icon: Award }
  ]
})
const stats = computed<GreetStat[]>(() => [
  {
    label: '待办',
    value: project.value?.taskTodo ?? 0,
    to: `/tasks?projectId=${id.value}`,
    icon: ICONS.SquareKanban,
    tint: 'cobalt'
  },
  {
    label: '进行中',
    value: project.value?.taskDoing ?? 0,
    to: `/tasks?projectId=${id.value}`,
    icon: ICONS.ChartGantt,
    tint: 'violet'
  },
  {
    label: '已完成',
    value: project.value?.taskDone ?? 0,
    to: `/tasks?projectId=${id.value}`,
    icon: ICONS.ListChecks,
    tint: 'teal'
  },
  {
    label: '里程碑',
    value: `${project.value?.milestoneDone ?? 0}/${project.value?.milestoneTotal ?? 0}`,
    to: `/gantt?projectId=${id.value}`,
    icon: Milestone,
    tint: 'amber'
  }
])
const memberPeople = computed(() =>
  memberList.value.map((member) => ({ id: member.userId, name: member.nickname }))
)
const feedRows = computed(() => feed.value.slice(0, 5))

watch(
  () => id.value,
  () => {
    void load()
  },
  { immediate: true }
)

async function load(): Promise<void> {
  const projectIdNow = id.value
  if (!projectIdNow) return
  ready.value = false
  projectReady.value = false
  tasks.value = []
  milestones.value = []
  achievements.value = []
  literatures.value = []
  meetings.value = []
  feed.value = []
  await scope.load(true)
  if (id.value !== projectIdNow) return
  projectReady.value = true
  const current = scope.projectById(projectIdNow)
  if (!current) {
    ready.value = true
    return
  }
  const todayBj = bjToday()
  try {
    const [taskRes, ms, achRes, litRes, mtgRes, membersRes] = await Promise.all([
      tasksApi.fetchTasks({ projectId: projectIdNow, page: 1, size: 100 }),
      projectsApi.fetchMilestones(projectIdNow),
      achievementsApi.fetchAchievements({ projectId: projectIdNow, page: 1, size: 10 }),
      literaturesApi.fetchLiteratures({ projectId: projectIdNow, page: 1, size: 10 }),
      meetingsApi.fetchMeetings({
        projectId: projectIdNow,
        from: todayBj,
        to: bjDayShift(todayBj, 6),
        order: 'asc',
        page: 1,
        size: 20
      }),
      projectsApi.fetchProjectMembers(projectIdNow)
    ])
    tasks.value = taskRes.list
    milestones.value = ms
    achievements.value = achRes.list
    literatures.value = litRes.list
    meetings.value = mtgRes.list
    memberList.value = membersRes.map((member) => ({
      userId: member.userId,
      nickname: member.nickname
    }))
    memberNicknames.value = membersRes.map((member) => member.nickname)
  } catch {
    // 失败提示由拦截器统一给出，面板各自呈现空态
  }
  // 最近留痕：所属课题组的动作明细，过滤出这个项目的
  const teamId = scope.teamById(current.teamId)?.id
  if (teamId) {
    try {
      const details = await fetchParticipationDetails({ teamId, page: 1, size: 100 })
      feed.value = details.list.filter((event) => event.source?.projectId === projectIdNow)
    } catch {
      // 失败提示由拦截器统一给出
    }
  }
  ready.value = true
}
</script>

<template>
  <div
    v-if="project && owner && tint"
    class="pg pg--dash"
    :style="{ '--tint': tint.dot, '--tint-soft': tint.soft, '--tint-ink': tint.ink }"
  >
    <DashGreeting
      script="in progress"
      :title="project.name"
      :chip="chip"
      :line="line"
      :next="nextLine"
      :actions="actions"
      :stats="stats"
    >
      <template #face>
        <AvatarStack :people="memberPeople" :size="46" :max="4" class="greet-stack" />
      </template>
    </DashGreeting>

    <!-- 里程碑轨道：项目的脊梁 -->
    <section class="panel panel--12 gx-panel" aria-labelledby="h-track">
      <header class="panel-head">
        <IconTile :icon="Milestone" :size="34" />
        <h2 id="h-track">里程碑</h2>
        <span class="gx-chip gx-chip--cobalt gx-chip--bare gx-num">
          {{ doneCount }}/{{ sortedMilestones.length }}
        </span>
        <router-link class="panel-more" :to="`/gantt?projectId=${id}`">
          甘特图
          <ArrowUpRight :size="13" aria-hidden="true" />
        </router-link>
      </header>
      <div v-if="track.length > 1" class="track-scroll">
        <div
          class="track"
          :class="{ 'is-all-done': doneCount === track.length }"
          :style="{
            '--done': `${doneX}%`,
            '--today': todayX === null ? undefined : `${todayX}%`
          }"
        >
          <ol class="track-stops">
            <li
              v-for="(stop, index) in track"
              :key="index"
              :class="[
                `is-${stop.state}`,
                { 'is-first': index === 0, 'is-last': index === track.length - 1 }
              ]"
              :style="{ '--x': `${stop.x}%` }"
            >
              <i></i>
              <b>{{ stop.name }}</b>
              <span class="gx-num">{{ stop.dateLabel }}</span>
            </li>
          </ol>
          <span v-if="todayX !== null" class="track-today" aria-hidden="true">
            <b>今天</b>
          </span>
        </div>
      </div>
      <p v-else-if="track.length === 1" class="track-single">
        <i :class="`is-${track[0].state}`" aria-hidden="true"></i>
        {{ track[0].name }} · {{ track[0].dateLabel }}
      </p>
      <p v-else-if="isPending" class="is-empty">审批通过后可创建任务与里程碑。</p>
      <p v-else class="is-empty">
        还没有里程碑。
        <router-link class="empty-action" :to="`/projects?projectId=${id}`">去项目设置</router-link>
      </p>
    </section>

    <div class="panels">
      <section class="panel panel--7 gx-panel" aria-labelledby="h-board">
        <header class="panel-head">
          <IconTile :icon="ICONS.SquareKanban" :size="34" />
          <h2 id="h-board">任务分布</h2>
          <span class="gx-chip gx-chip--cobalt gx-chip--bare gx-num">{{ total }}</span>
          <router-link class="panel-more" :to="`/tasks?projectId=${id}`">
            任务看板
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <div v-if="ready && total" class="board">
          <div v-for="column in columns" :key="column.key" class="board-col">
            <header>
              {{ column.title }}
              <b class="gx-num">{{ column.count }}</b>
            </header>
            <router-link
              v-for="card in column.cards"
              :key="card.id"
              class="board-card"
              :to="`/tasks?projectId=${id}&taskId=${card.id}`"
            >
              {{ card.title }}
            </router-link>
            <router-link
              v-if="column.count > column.cards.length"
              class="board-more"
              :to="`/tasks?projectId=${id}`"
            >
              另外 {{ column.count - column.cards.length }} 项
            </router-link>
          </div>
        </div>
        <div v-else-if="!ready" class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 4" :key="n"></i>
        </div>
        <p v-else-if="isPending" class="is-empty">审批通过后可创建任务与里程碑。</p>
        <p v-else class="is-empty">
          还没有任务。
          <router-link class="empty-action" :to="`/tasks?projectId=${id}`">新建任务</router-link>
        </p>
      </section>

      <section class="panel panel--5 gx-panel" aria-labelledby="h-meetings">
        <header class="panel-head">
          <IconTile :icon="ICONS.CalendarDays" tint="violet" :size="34" />
          <h2 id="h-meetings">近期会议</h2>
          <router-link class="panel-more" :to="`/meetings?projectId=${id}`">
            会议与讨论
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="ready" class="meetings">
          <li v-for="meeting in meetings" :key="meeting.id">
            <router-link class="meeting" :to="`/meetings?projectId=${id}&meetingId=${meeting.id}`">
              <span class="mtg-date">
                <em>{{ Number(meeting.heldAt.slice(5, 7)) }}月</em>
                <b class="gx-num">{{ meeting.heldAt.slice(8, 10) }}</b>
              </span>
              <span class="mtg-body">
                <b>{{ meeting.title }}</b>
                <span>
                  {{ dayName(meeting.heldAt.slice(0, 10)) }} {{ hhmm(meeting.heldAt) }}
                  <template v-if="meeting.location">· {{ meeting.location }}</template>
                </span>
              </span>
            </router-link>
          </li>
          <li v-if="!meetings.length" class="is-empty">
            近 7 天没有会议。
            <router-link class="empty-action" :to="`/meetings?projectId=${id}`">去安排</router-link>
          </li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </section>

      <section class="panel panel--4 gx-panel" aria-labelledby="h-achievements">
        <header class="panel-head">
          <IconTile :icon="ICONS.Award" tint="amber" :size="34" />
          <h2 id="h-achievements">成果</h2>
          <span class="gx-chip gx-chip--amber gx-chip--bare gx-num">{{ achievements.length }}</span>
          <router-link class="panel-more" :to="`/achievements?projectId=${id}`">
            成果管理
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="ready">
          <li v-for="item in achievements" :key="item.id">
            <router-link class="row" :to="`/achievements?projectId=${id}&id=${item.id}`">
              <span class="row-body">
                <b>{{ item.title }}</b>
                <span>
                  {{ ACH_TYPE[item.type] }} ·
                  <template v-for="(m, i) in item.members" :key="m.userId">
                    <i v-if="i">、</i>
                    <UserLink inline :id="m.userId" :name="m.nickname">{{ m.nickname }}</UserLink>
                  </template>
                </span>
              </span>
              <span class="gx-chip" :class="ACH_STATE[item.approvalStatus].cls">
                {{ ACH_STATE[item.approvalStatus].label }}
              </span>
            </router-link>
          </li>
          <li v-if="!achievements.length" class="is-empty">
            还没有登记成果。
            <router-link class="empty-action" :to="`/achievements?projectId=${id}`">
              上报成果
            </router-link>
          </li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </section>

      <section class="panel panel--4 gx-panel" aria-labelledby="h-literature">
        <header class="panel-head">
          <IconTile :icon="ICONS.BookOpen" tint="sky" :size="34" />
          <h2 id="h-literature">相关文献</h2>
          <span class="gx-chip gx-chip--sky gx-chip--bare gx-num">{{ literatures.length }}</span>
          <router-link class="panel-more" :to="`/literatures?projectId=${id}`">
            文献
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="ready">
          <li v-for="item in literatures" :key="item.id">
            <router-link class="row" :to="`/literatures?projectId=${id}&id=${item.id}`">
              <span class="row-body">
                <b>{{ item.title }}</b>
                <span>
                  <UserLink inline :id="item.uploaderId" :name="item.uploaderName">
                    {{ item.uploaderName }}
                  </UserLink>
                  · {{ mdLabel(item.createdAt.slice(0, 10)) }}
                </span>
              </span>
              <span class="gx-chip" :class="READ_STATE[item.readStatus].cls">
                {{ READ_STATE[item.readStatus].label }}
              </span>
            </router-link>
          </li>
          <li v-if="!literatures.length" class="is-empty">
            还没有关联到这个项目的文献。
            <router-link class="empty-action" :to="`/literatures?projectId=${id}`">
              去上传
            </router-link>
          </li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </section>

      <section class="panel panel--4 gx-panel" aria-labelledby="h-feed">
        <header class="panel-head">
          <IconTile :icon="ICONS.Inbox" tint="sky" :size="34" />
          <h2 id="h-feed">最近留痕</h2>
          <router-link v-if="owner" class="panel-more" :to="`/contribution?teamId=${owner.id}`">
            参与度分析
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="ready">
          <li v-for="event in feedRows" :key="event.id">
            <span class="row">
              <i
                class="row-dot"
                :style="{ background: DIM_TINT[dimOfEvent(event)] }"
                aria-hidden="true"
              ></i>
              <span class="row-body">
                <b>{{ event.source?.title ?? '协作动作' }}</b>
                <span>
                  <UserLink :id="event.userId" :name="nicknameOf(event.userId, '成员')">
                    <span>{{ nicknameOf(event.userId, '成员') }}</span>
                  </UserLink>
                </span>
              </span>
              <em class="gx-num">{{ dayLabel(event.createdAt) }}</em>
            </span>
          </li>
          <li v-if="!feedRows.length" class="is-empty">还没有留下协作动作。</li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </section>
    </div>

    <footer class="home-foot">
      <span>Labloom · 校园科研项目协作与成果管理平台</span>
    </footer>
  </div>

  <div v-else-if="projectReady" class="pg pg--dash">
    <section class="panel gx-panel nf">
      <h2>没有找到这个项目</h2>
      <p>地址里的项目不存在，或它不属于你的课题组。</p>
      <router-link class="gx-btn gx-btn--glass gx-btn--sm" to="/home">回到个人首页</router-link>
    </section>
  </div>

  <div v-else class="pg pg--dash">
    <section class="panel gx-panel">
      <div class="pg-skeleton" aria-hidden="true">
        <i v-for="n in 6" :key="n"></i>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* 空态里的动作链接：一行文案 + 一个能填上它的动作 */
.empty-action {
  margin-left: 6px;
  font-weight: 600;
  color: var(--gx-indigo);
}
.empty-action:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.track-scroll {
  overflow-x: auto;
  scrollbar-width: thin;
}
/* 里程碑是列表；「今天」标记不是列表项，放在列表外的同一个定位容器里 */
.track {
  position: relative;
  min-width: 460px;
  height: 78px;
  margin: 12px 0 0;
}
.track-stops {
  display: contents;
}
.track::before {
  content: '';
  position: absolute;
  top: 7px;
  right: 0;
  left: 0;
  height: 2px;
  border-radius: 1px;
  background: rgb(95 106 142 / 18%);
}
.track::after {
  content: '';
  position: absolute;
  top: 7px;
  left: 0;
  width: var(--done, 0%);
  height: 2px;
  border-radius: 1px;
  background: var(--tint);
  transition: width 700ms var(--gx-ease);
}
/* 每个里程碑一格定宽：圆点落在 --x 上，标签居中；首尾两格贴着轨道两端对齐 */
.track li {
  position: absolute;
  top: 0;
  left: var(--x);
  display: grid;
  justify-items: center;
  gap: 1px;
  width: 150px;
  text-align: center;
  transform: translateX(-50%);
}
.track li.is-first {
  justify-items: start;
  text-align: left;
  transform: none;
}
.track li.is-last {
  justify-items: end;
  text-align: right;
  transform: translateX(-100%);
}
.track li i {
  position: relative;
  z-index: 1;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: rgb(255 255 255 / 88%);
  box-shadow: inset 0 0 0 2px rgb(95 106 142 / 32%);
}
.track li.is-done i {
  background: var(--tint);
  box-shadow:
    inset 0 0 0 2px rgb(255 255 255 / 72%),
    0 0 0 3px var(--tint-soft);
}
.track li.is-current i {
  box-shadow:
    inset 0 0 0 2px var(--tint),
    0 0 0 5px var(--tint-soft);
}
.track li b {
  display: -webkit-box;
  margin-top: 9px;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--gx-ink);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.track li.is-next b {
  font-weight: 500;
  color: var(--gx-ink-3);
}
.track li span {
  font-size: 12px;
  color: var(--gx-ink-3);
}
.track-today {
  position: absolute;
  top: -3px;
  left: var(--today, 0%);
  z-index: 2;
  width: 2px;
  height: 20px;
  border-radius: 1px;
  background: var(--gx-indigo);
}
.track-today b {
  position: absolute;
  top: -4px;
  left: 50%;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--gx-indigo);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
  color: #fff;
  transform: translateX(-50%);
}
.track-single {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 14px 0 4px;
  padding-left: 8px;
  font-size: 13.5px;
  color: var(--gx-ink-2);
}
.track-single i {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 2px var(--tint);
}
.track-single i.is-next {
  box-shadow: inset 0 0 0 2px rgb(95 106 142 / 32%);
}
@media (max-width: 900px) {
  .track {
    height: 92px;
  }
  .track li {
    width: 108px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .track::after {
    transition: none;
  }
}
</style>
