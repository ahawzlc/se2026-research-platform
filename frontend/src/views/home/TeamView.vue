<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUpRight, CalendarDays, KeyRound, Plus, Users } from '@lucide/vue'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import AvatarStack from '@/components/glass/AvatarStack.vue'
import UserLink from '@/components/glass/UserLink.vue'
import IconTile from '@/components/glass/IconTile.vue'
import { ICONS } from '@/components/glass/icons'
import { DIMENSIONS, DIM_TINT, type DimensionKey } from '@/views/landing/participation'
import { ROLE_CLS, roleLabel, TINTS } from '@/shell/tints'
import { useScopeStore, type ProjectScope } from '@/store/scope'
import { useScope } from '@/shell/useScope'
import { approvalsApi, meetingsApi, projectsApi, teamsApi } from '@/api'
import type { ApprovalItem } from '@/api/approvals'
import type { MeetingItem } from '@/api/meetings'
import type { MilestoneItem } from '@/api/projects'
import type { TeamMemberItem } from '@/api/teams'
import {
  fetchParticipation,
  fetchParticipationDetails,
  type ParticipationEvent,
  type ParticipationSummary
} from '@/api/stats'
import DashGreeting from './DashGreeting.vue'
import ProjectCard from './ProjectCard.vue'
import type { GreetAction, GreetStat } from './dash'
import { bjDayShift, bjToday, dayLabel, dayName, dimOfEvent, hhmm } from './format'

// 课题组 dashboard：三层里的第二层。成员、审批、参与度画像归课题组；项目是下一层逐个列出
const scope = useScopeStore()
const { teamId } = useScope()
const team = computed(() => scope.teamById(teamId.value))
const tint = computed(() => (team.value ? TINTS[team.value.tint] : undefined))

const teamReady = ref(false) // store 加载完成（含「没有找到」判定）
const ready = ref(false) // 面板数据就绪
const members = ref<TeamMemberItem[]>([])
const participation = ref<ParticipationSummary | null>(null)
const approvals = ref<ApprovalItem[]>([])
const meetings = ref<MeetingItem[]>([])
const feed = ref<ParticipationEvent[]>([])
const inviteCode = ref('')
/** 项目 → 里程碑 / 成员（卡片与「成员所属项目」用） */
const projectMilestones = ref<Record<string, MilestoneItem[]>>({})
const projectMemberIds = ref<Record<string, string[]>>({})
const projectMembers = ref<Record<string, Array<{ id: string; name: string; avatar?: string }>>>({})

/* 该课题组下的项目：进行中 → 待审批 / 已驳回 → 未开始 → 已结题 → 已归档 */
const sortedProjects = computed<ProjectScope[]>(() => {
  const key = (project: ProjectScope): number =>
    project.approvalStatus === 'pending' || project.approvalStatus === 'rejected'
      ? 1
      : { active: 0, planning: 2, finished: 3, archived: 4 }[project.status]
  return [...scope.projectsOf(teamId.value)].sort((a, b) => key(a) - key(b))
})
const running = computed(() => sortedProjects.value.filter((p) => p.status === 'active').length)
const projectIds = computed(() => new Set(sortedProjects.value.map((project) => project.id)))
const isOwner = computed(() => roleLabel(team.value?.role ?? '') === '组长')

const whoName = computed(() => {
  const map = new Map(members.value.map((member) => [member.userId, member.nickname]))
  return (userId: string): string => map.get(userId) ?? '成员'
})

/* 参与度画像：成员按花名册顺序列出，各维度按本人权重占比摊开 */
const picture = computed(() => {
  const summary = participation.value
  if (!summary?.members.length) return []
  return summary.members.map((member) => {
    const total = member.dimensions.reduce((sum, dim) => sum + dim.raw, 0)
    return {
      userId: member.userId,
      name: member.nickname,
      segs: member.dimensions.map((dim) => ({
        key: dim.key,
        pct: total ? (dim.raw / total) * 100 : 0
      }))
    }
  })
})

function projectsOfMember(userId: string): string {
  return sortedProjects.value
    .filter((project) => (projectMemberIds.value[project.id] ?? []).includes(userId))
    .map((project) => project.name)
    .join(' · ')
}

const line = computed(() => {
  if (!team.value) return ''
  return `${team.value.memberCount ?? members.value.length} 位成员 · ${sortedProjects.value.length} 个项目，${running.value} 个进行中 · ${approvals.value.length} 项待审批`
})
const nextLine = computed(() => {
  const next = meetings.value[0]
  return next
    ? `${dayName(next.heldAt.slice(0, 10))} ${hhmm(next.heldAt)} · ${next.title}`
    : undefined
})
const actions = computed<GreetAction[]>(() => [
  { title: '邀请同伴', to: `/members?teamId=${teamId.value}`, icon: KeyRound },
  // create=1：项目管理页见到它才弹新建窗口；只带 teamId 的地址是来看项目列表的
  { title: '新建项目', to: `/projects?teamId=${teamId.value}&create=1`, icon: Plus, primary: true }
])
const stats = computed<GreetStat[]>(() => [
  {
    label: '成员',
    value: team.value?.memberCount ?? members.value.length,
    to: `/members?teamId=${teamId.value}`,
    icon: Users,
    tint: 'cobalt'
  },
  {
    label: '进行中项目',
    value: running.value,
    to: `/projects?teamId=${teamId.value}`,
    icon: ICONS.FolderKanban,
    tint: 'violet'
  },
  {
    label: '待审批',
    value: approvals.value.length,
    to: `/approvals?tab=inbox&teamId=${teamId.value}`,
    icon: ICONS.Stamp,
    tint: 'amber'
  },
  {
    label: '近 7 天会议',
    value: meetings.value.length,
    to: '/meetings',
    icon: CalendarDays,
    tint: 'teal'
  }
])
const memberPeople = computed(() =>
  members.value.map((member) => ({
    id: member.userId,
    name: member.nickname,
    avatar: member.avatar
  }))
)
const feedRows = computed(() => feed.value.slice(0, 6))

const nextMilestoneOf = (projectId: string): MilestoneItem | null => {
  const pending = (projectMilestones.value[projectId] ?? []).filter(
    (milestone) => milestone.status === 'pending'
  )
  if (!pending.length) return null
  return [...pending].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'))[0]
}

watch(
  () => teamId.value,
  () => {
    void load()
  },
  { immediate: true }
)

async function load(): Promise<void> {
  const id = teamId.value
  if (!id) return
  ready.value = false
  teamReady.value = false
  members.value = []
  participation.value = null
  approvals.value = []
  meetings.value = []
  feed.value = []
  inviteCode.value = ''
  await scope.load(true)
  if (teamId.value !== id) return
  teamReady.value = true
  if (!scope.teamById(id)) {
    ready.value = true
    return
  }
  const today = bjToday()
  try {
    const [memberRes, pic, apx, mtg, details] = await Promise.all([
      teamsApi.fetchTeamMembers(id, { page: 1, size: 100 }),
      fetchParticipation(id),
      approvalsApi.fetchApprovals({ box: 'inbox', status: 'pending', page: 1, size: 50 }),
      meetingsApi.fetchMeetings({
        from: today,
        to: bjDayShift(today, 6),
        order: 'asc',
        page: 1,
        size: 50
      }),
      fetchParticipationDetails({ teamId: id, page: 1, size: 100 })
    ])
    members.value = memberRes.list
    participation.value = pic
    approvals.value = apx.list.filter((item) => item.team.id === id)
    meetings.value = mtg.list.filter((item) => projectIds.value.has(item.projectId))
    feed.value = details.list
  } catch {
    // 失败提示由拦截器统一给出，面板各自呈现空态
  }
  ready.value = true
  void loadProjectExtras()
  if (isOwner.value) {
    try {
      inviteCode.value = (await teamsApi.fetchTeamInviteCode(id)).inviteCode
    } catch {
      // 邀请码仅组长可见，拿不到就不展示
    }
  }
}

/** 项目卡的下一个里程碑与成员昵称：并行补齐，不阻塞面板 */
async function loadProjectExtras(): Promise<void> {
  await Promise.all(
    sortedProjects.value.map(async (project) => {
      try {
        const [milestones, memberList] = await Promise.all([
          projectsApi.fetchMilestones(project.id),
          projectsApi.fetchProjectMembers(project.id)
        ])
        projectMilestones.value[project.id] = milestones
        projectMemberIds.value[project.id] = memberList.map((member) => member.userId)
        projectMembers.value[project.id] = memberList.map((member) => ({
          id: member.userId,
          name: member.nickname,
          avatar: member.avatar
        }))
      } catch {
        // 失败提示由拦截器统一给出；卡片退化成无里程碑
      }
    })
  )
}
</script>

<template>
  <div
    v-if="team && tint"
    class="pg pg--dash"
    :style="{ '--tint': tint.dot, '--tint-soft': tint.soft, '--tint-ink': tint.ink }"
  >
    <DashGreeting
      script="all hands,"
      :title="team.name"
      :chip="{ text: `我是${roleLabel(team.role)}`, cls: ROLE_CLS[roleLabel(team.role)] }"
      :line="line"
      :next="nextLine"
      :actions="actions"
      :stats="stats"
    >
      <template #face>
        <AvatarStack :people="memberPeople" :size="46" :max="4" class="greet-stack" />
      </template>
    </DashGreeting>

    <div class="sec-head gx-enter" style="--i: 5">
      <h2>项目</h2>
      <span class="gx-chip gx-chip--bare gx-num">{{ sortedProjects.length }}</span>
      <router-link class="panel-more" :to="`/projects?teamId=${teamId}`">
        项目管理
        <ArrowUpRight :size="13" aria-hidden="true" />
      </router-link>
    </div>
    <div v-if="teamReady" class="cards gx-enter" style="--i: 5">
      <template v-if="sortedProjects.length">
        <ProjectCard
          v-for="project in sortedProjects"
          :key="project.id"
          :project="project"
          :people="projectMembers[project.id] ?? []"
          :next-milestone="nextMilestoneOf(project.id)"
        />
      </template>
      <article v-else class="pc gx-panel gx-tight">
        <header class="pc-head">
          <h3>还没有项目</h3>
        </header>
        <footer class="pc-foot">
          <router-link class="pc-pending" :to="`/projects?teamId=${teamId}&create=1`">
            新建项目
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </footer>
      </article>
    </div>
    <div v-else class="cards">
      <article class="pc gx-panel gx-tight">
        <div class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </article>
    </div>

    <div class="panels">
      <section class="panel panel--4 gx-panel" aria-labelledby="h-approvals">
        <header class="panel-head">
          <IconTile :icon="ICONS.Stamp" tint="amber" :size="34" />
          <h2 id="h-approvals">待审批</h2>
          <span class="gx-chip gx-chip--amber gx-chip--bare gx-num">{{ approvals.length }}</span>
          <router-link class="panel-more" :to="`/approvals?tab=inbox&teamId=${teamId}`">
            审批
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="ready" class="approvals">
          <li v-for="item in approvals" :key="item.id">
            <router-link class="approval" :to="`/approvals?tab=inbox&id=${item.id}`">
              <span
                class="gx-chip"
                :class="item.type === 'project_founding' ? 'gx-chip--cobalt' : 'gx-chip--teal'"
              >
                {{ item.type === 'project_founding' ? '立项' : '成果' }}
              </span>
              <span class="ap-body">
                <b>{{ item.ref.title }}</b>
                <span>
                  <UserLink inline :id="item.applicant.id" :name="item.applicant.nickname">
                    {{ item.applicant.nickname }}
                  </UserLink>
                  提交
                </span>
              </span>
              <em>{{ dayLabel(item.createdAt) }}</em>
            </router-link>
          </li>
          <li v-if="!approvals.length" class="is-empty">没有等着我处理的单子。</li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </section>

      <section class="panel panel--4 gx-panel" aria-labelledby="h-picture">
        <header class="panel-head">
          <IconTile :icon="ICONS.Radar" :size="34" />
          <h2 id="h-picture">参与度画像</h2>
          <router-link class="panel-more" :to="`/contribution?teamId=${teamId}`">
            详情
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="ready" class="activity">
          <li v-for="row in picture" :key="row.name">
            <UserLink :id="row.userId" :name="row.name">
              <AvatarFace :name="row.name" :size="26" />
            </UserLink>
            <UserLink :id="row.userId" :name="row.name">
              <span class="act-name">{{ row.name }}</span>
            </UserLink>
            <span class="act-bar" aria-hidden="true">
              <i
                v-for="seg in row.segs"
                :key="seg.key"
                :style="{ width: `${seg.pct}%`, background: DIM_TINT[seg.key as DimensionKey] }"
              ></i>
            </span>
          </li>
          <li v-if="!picture.length" class="is-empty">还没有参与度数据。</li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 4" :key="n"></i>
        </div>
        <div class="legend" aria-hidden="true">
          <span v-for="dim in DIMENSIONS" :key="dim.key">
            <i :style="{ background: DIM_TINT[dim.key] }"></i>
            {{ dim.label }}
          </span>
        </div>
      </section>

      <section class="panel panel--4 gx-panel" aria-labelledby="h-members">
        <header class="panel-head">
          <IconTile :icon="ICONS.Users" tint="violet" :size="34" />
          <h2 id="h-members">成员</h2>
          <span class="gx-chip gx-chip--violet gx-chip--bare gx-num">
            {{ team.memberCount ?? members.length }}
          </span>
          <router-link class="panel-more" :to="`/members?teamId=${teamId}`">
            管理
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="ready">
          <li v-for="member in members" :key="member.userId">
            <router-link class="row" :to="`/members?teamId=${teamId}`">
              <UserLink inline :id="member.userId" :name="member.nickname" :size="30">
                <AvatarFace :name="member.nickname" :avatar="member.avatar" :size="30" />
              </UserLink>
              <span class="row-body">
                <b>
                  <UserLink inline :id="member.userId" :name="member.nickname">
                    {{ member.nickname }}
                  </UserLink>
                </b>
                <span>{{ projectsOfMember(member.userId) || '尚未加入项目' }}</span>
              </span>
              <span class="gx-chip" :class="ROLE_CLS[roleLabel(member.role)]">
                {{ roleLabel(member.role) }}
              </span>
            </router-link>
          </li>
          <li v-if="!members.length" class="is-empty">还没有成员。</li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 4" :key="n"></i>
        </div>
        <p v-if="inviteCode" class="panel-note">
          <KeyRound :size="12" aria-hidden="true" />
          邀请码
          <b class="gx-num">{{ inviteCode }}</b>
        </p>
      </section>

      <section class="panel panel--6 gx-panel" aria-labelledby="h-meetings">
        <header class="panel-head">
          <IconTile :icon="ICONS.CalendarDays" tint="violet" :size="34" />
          <h2 id="h-meetings">近期会议</h2>
          <router-link class="panel-more" to="/meetings">
            会议与讨论
            <ArrowUpRight :size="13" aria-hidden="true" />
          </router-link>
        </header>
        <ul v-if="ready" class="meetings">
          <li v-for="meeting in meetings" :key="meeting.id">
            <router-link
              class="meeting"
              :to="`/meetings?projectId=${meeting.projectId}&meetingId=${meeting.id}`"
            >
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
                <span class="mtg-project">{{ meeting.projectName }}</span>
              </span>
            </router-link>
          </li>
          <li v-if="!meetings.length" class="is-empty">
            近 7 天没有会议。
            <router-link class="empty-action" to="/meetings">去安排</router-link>
          </li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 3" :key="n"></i>
        </div>
      </section>

      <section class="panel panel--6 gx-panel" aria-labelledby="h-feed">
        <header class="panel-head">
          <IconTile :icon="ICONS.Inbox" tint="sky" :size="34" />
          <h2 id="h-feed">最近留痕</h2>
          <router-link class="panel-more" :to="`/contribution?teamId=${teamId}`">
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
                  <UserLink :id="event.userId" :name="whoName(event.userId)">
                    <span>{{ whoName(event.userId) }}</span>
                  </UserLink>
                  <template v-if="event.source?.projectId">
                    · {{ scope.projectById(event.source.projectId)?.name }}
                  </template>
                </span>
              </span>
              <em class="gx-num">{{ dayLabel(event.createdAt) }}</em>
            </span>
          </li>
          <li v-if="!feedRows.length" class="is-empty">还没有留下协作动作。</li>
        </ul>
        <div v-else class="pg-skeleton" aria-hidden="true">
          <i v-for="n in 4" :key="n"></i>
        </div>
      </section>
    </div>

    <footer class="home-foot">
      <span>Labloom · 校园科研项目协作与成果管理平台</span>
    </footer>
  </div>

  <div v-else-if="teamReady" class="pg pg--dash">
    <section class="panel gx-panel nf">
      <h2>没有找到这个课题组</h2>
      <p>地址里的课题组不存在，或你还没有加入。</p>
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
.pc .pg-skeleton {
  padding: 6px 0;
}
</style>
