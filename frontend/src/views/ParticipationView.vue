<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useUserStore } from '@/store/user'
import { ElMessage } from 'element-plus'
import { Radar, TriangleAlert, Users } from '@lucide/vue'
import { fetchMyTeams, type MyTeamItem } from '@/api/teams'
import {
  fetchAllParticipationDetails,
  fetchParticipation,
  type ParticipationSummary
} from '@/api/stats'
import EmptyState from '@/shell/EmptyState.vue'
import PageHead from '@/shell/PageHead.vue'
import { useSyncedScope } from '@/shell/useScope'
import ParticipationChart from '@/components/participation/ParticipationChart.vue'
import ParticipationDetails from '@/components/participation/ParticipationDetails.vue'
import UserLink from '@/components/glass/UserLink.vue'
import {
  buildParticipationCsv,
  buildWeeklyReportMarkdown,
  type BeijingWeekPeriod,
  getBeijingDate,
  getBeijingWeekPeriod,
  parseWeeklyReportPreview
} from '@/utils/participation-export'
import {
  distributionOption,
  radarOption,
  weeklyOption
} from '@/components/participation/chart-options'

// docs/03 第七节：参与度图表必须附带的固定说明文案（summary 里有后端口径时优先用后端的）
const disclaimer = '本图表反映成员在平台内的协作行为分布，仅作团队过程参考，不构成科研贡献评价。'

const router = useRouter()
const userStore = useUserStore()
const teams = ref<MyTeamItem[]>([])
const teamId = ref('')
// 当前课题组跟地址栏的 ?teamId= 同步：页面头胶囊、侧栏入口、深链都指向同一个组
useSyncedScope('team', teamId)
const teamsLoading = ref(false)
const teamsFailed = ref(false)
const summary = ref<ParticipationSummary | null>(null)
const summaryAttempt = ref(0)
const summaryLoading = ref(false)
const summaryFailed = ref(false)
const selectedUserId = ref('')
const detailsOpen = ref(false)
const detailFilter = ref<{ userId?: string; dimension?: string; weekStart?: string }>({})
const weeklyReportLoading = ref(false)
const weeklyReportOpen = ref(false)
const weeklyReportMarkdown = ref('')
const weeklyReportTeamName = ref('')
const weeklyReportPeriod = ref<BeijingWeekPeriod | null>(null)
let weeklyReportController: InstanceType<typeof window.AbortController> | null = null

const team = computed(() => teams.value.find((item) => item.id === teamId.value))
const weeklyReportBlocks = computed(() => parseWeeklyReportPreview(weeklyReportMarkdown.value))
const activeMembers = computed(
  () => summary.value?.members.filter((member) => member.hasData) ?? []
)
const selectedMember = computed(() =>
  activeMembers.value.find((member) => member.userId === selectedUserId.value)
)
const radar = computed(() =>
  summary.value && selectedMember.value
    ? radarOption(summary.value.dimensions, selectedMember.value)
    : null
)
const distribution = computed(() => distributionOption(activeMembers.value))
const weekly = computed(() => weeklyOption(summary.value?.weekly ?? []))
const selectedDimensions = computed(
  () =>
    summary.value?.dimensions.map((dimension) => ({
      ...dimension,
      value: selectedMember.value?.dimensions.find((value) => value.key === dimension.key)
    })) ?? []
)

async function loadTeams(): Promise<void> {
  teamsLoading.value = true
  teamsFailed.value = false
  try {
    const data = await fetchMyTeams()
    teams.value = data
    if (!data.some((item) => item.id === teamId.value)) {
      // 没带 ?teamId= 或组不在名单里：回落到第一个组，teamId 变化会触发下面的加载
      teamId.value = data[0]?.id ?? ''
    } else {
      // 地址栏上的组本来就有效：汇总数据还没加载过，这里补一次触发
      summaryAttempt.value += 1
    }
  } catch {
    teamsFailed.value = true
  } finally {
    teamsLoading.value = false
  }
}

watch([teamId, summaryAttempt], async ([id], [previousId], onCleanup) => {
  const request = new window.AbortController()
  onCleanup(() => request.abort())
  if (id !== previousId) {
    detailsOpen.value = false
    summary.value = null
    selectedUserId.value = ''
  }
  summaryFailed.value = false
  summaryLoading.value = Boolean(id)
  if (!id) return
  try {
    const data = await fetchParticipation(id, request.signal)
    if (request.signal.aborted) return
    summary.value = data
    if (!data.members.some((member) => member.userId === selectedUserId.value && member.hasData))
      // 默认选中自己：自己暂无数据时才回退到第一个有数据的成员（通常是组长）
      selectedUserId.value =
        data.members.find((member) => member.userId === userStore.userInfo?.id && member.hasData)
          ?.userId ??
        data.members.find((member) => member.hasData)?.userId ??
        ''
  } catch {
    if (!request.signal.aborted) summaryFailed.value = true
  } finally {
    if (!request.signal.aborted) summaryLoading.value = false
  }
})

function showDetails(filter: typeof detailFilter.value = {}) {
  detailFilter.value = filter
  detailsOpen.value = true
}

function selectBar(index: number) {
  const member = activeMembers.value[index]
  if (!member) return
  selectedUserId.value = member.userId
  showDetails({ userId: member.userId })
}

function selectWeek(index: number) {
  const week = summary.value?.weekly[index]
  if (week) showDetails({ weekStart: week.weekStart })
}

function downloadTextFile(filename: string, text: string, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function safeFilenamePart(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '_').trim() || 'team'
}

function exportCsv(): void {
  if (!summary.value || !team.value) return
  try {
    const date = getBeijingDate()
    const csv = buildParticipationCsv(team.value.name, summary.value, date)
    const filename = `参与度-${safeFilenamePart(team.value.name)}-${date}.csv`
    downloadTextFile(filename, csv, 'text/csv;charset=utf-8')
    ElMessage.success('CSV 已导出')
  } catch {
    ElMessage.error('CSV 导出失败，请稍后重试')
  }
}

async function generateWeeklyReport(): Promise<void> {
  const currentSummary = summary.value
  const currentTeam = team.value
  if (!currentSummary || !currentTeam) return
  weeklyReportController?.abort()
  const controller = new window.AbortController()
  weeklyReportController = controller
  const selectedTeamId = teamId.value
  const selectedTeamName = currentTeam.name
  weeklyReportLoading.value = true
  try {
    const period = getBeijingWeekPeriod()
    const events = await fetchAllParticipationDetails(
      { teamId: selectedTeamId, weekStart: period.weekStart },
      controller.signal
    )
    if (controller.signal.aborted || selectedTeamId !== teamId.value) return
    const memberNames = new Map(
      currentSummary.members.map((member) => [member.userId, member.nickname])
    )
    weeklyReportTeamName.value = selectedTeamName
    weeklyReportPeriod.value = period
    weeklyReportMarkdown.value = buildWeeklyReportMarkdown(
      selectedTeamName,
      period,
      events,
      memberNames
    )
    weeklyReportOpen.value = true
  } catch (error) {
    if (!controller.signal.aborted) {
      ElMessage.error(error instanceof Error ? error.message : '周报生成失败，请稍后重试')
    }
  } finally {
    if (weeklyReportController === controller) {
      weeklyReportLoading.value = false
      weeklyReportController = null
    }
  }
}

async function copyWeeklyReport(): Promise<void> {
  let copied = false
  try {
    await navigator.clipboard.writeText(weeklyReportMarkdown.value)
    copied = true
  } catch {
    try {
      const textarea = document.createElement('textarea')
      textarea.value = weeklyReportMarkdown.value
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      copied = document.execCommand('copy')
      textarea.remove()
    } catch {
      // copied 仍为 false，向用户显示复制失败提示。
    }
  }
  if (copied) ElMessage.success('Markdown 周报已复制')
  else ElMessage.error('复制失败，请检查浏览器剪贴板权限')
}

function downloadWeeklyReport(): void {
  const weekStart = weeklyReportPeriod.value?.weekStart ?? getBeijingWeekPeriod().weekStart
  const filename = `参与度周报-${safeFilenamePart(weeklyReportTeamName.value)}-${weekStart}.md`
  downloadTextFile(filename, weeklyReportMarkdown.value, 'text/markdown;charset=utf-8')
  ElMessage.success('Markdown 周报已下载')
}

watch(teamId, () => weeklyReportController?.abort())
onBeforeUnmount(() => weeklyReportController?.abort())

onMounted(() => {
  void loadTeams()
})
</script>

<template>
  <div class="pg">
    <PageHead title="参与度画像">
      <template #actions>
        <el-button :disabled="!summary || summaryLoading || weeklyReportLoading" @click="exportCsv">
          导出 CSV
        </el-button>
        <el-button
          type="primary"
          :loading="weeklyReportLoading"
          :disabled="!summary || summaryLoading"
          @click="generateWeeklyReport"
        >
          生成本周周报
        </el-button>
      </template>
    </PageHead>

    <!-- 工具条：概览数字 + 成员筛选 + 刷新 -->
    <div v-if="summary" class="pg-toolbar">
      <span class="gx-chip gx-chip--cobalt">
        有效行为&nbsp;
        <b class="gx-num">{{ summary.sampleSize }}</b>
        &nbsp;条
      </span>
      <span class="gx-chip gx-chip--neutral">
        有记录成员&nbsp;
        <b class="gx-num">{{ activeMembers.length }}</b>
        &nbsp;/&nbsp;{{ summary.memberCount }}
      </span>
      <span class="gx-chip gx-chip--teal">
        活跃&nbsp;
        <b class="gx-num">{{ summary.weekly.length }}</b>
        &nbsp;周
      </span>
      <span class="pg-spacer"></span>
      <el-select
        v-if="activeMembers.length"
        v-model="selectedUserId"
        aria-label="选择画像成员"
        class="member-picker"
      >
        <el-option
          v-for="member in activeMembers"
          :key="member.userId"
          :label="member.nickname"
          :value="member.userId"
        />
      </el-select>
      <el-button link :loading="summaryLoading" @click="summaryAttempt++">刷新数据</el-button>
    </div>

    <!-- 加载：骨架条 -->
    <section v-if="!summary && (teamsLoading || summaryLoading)" class="panel gx-panel">
      <div class="pg-skeleton" aria-label="正在加载参与度数据">
        <i v-for="n in 6" :key="n"></i>
      </div>
    </section>

    <!-- 失败：一句话 + 重试 -->
    <section v-else-if="!teams.length && teamsFailed" class="panel gx-panel">
      <EmptyState :icon="TriangleAlert" tint="coral" title="参与度数据加载失败">
        <el-button type="primary" @click="loadTeams">重试</el-button>
      </EmptyState>
    </section>
    <section v-else-if="!teams.length" class="panel gx-panel">
      <EmptyState :icon="Users" tint="violet" title="还没有可统计的课题组">
        <el-button type="primary" @click="router.push({ name: 'members' })">
          前往课题组成员
        </el-button>
      </EmptyState>
    </section>
    <section v-else-if="!summary && summaryFailed" class="panel gx-panel">
      <EmptyState :icon="TriangleAlert" tint="coral" title="参与度数据加载失败">
        <el-button type="primary" @click="summaryAttempt++">重试</el-button>
      </EmptyState>
    </section>

    <template v-else-if="summary">
      <el-alert
        v-if="summaryFailed"
        type="warning"
        title="刷新失败，当前显示上次成功加载的数据"
        :closable="false"
        show-icon
      />

      <!-- 没有任何有效行为 -->
      <section v-if="!summary.hasData" class="panel gx-panel">
        <EmptyState :icon="Radar" tint="sky" title="当前课题组暂无有效行为记录">
          <el-button type="primary" @click="router.push({ name: 'tasks' })">前往任务看板</el-button>
          <el-button @click="showDetails()">查看行为明细</el-button>
        </EmptyState>
      </section>

      <template v-else>
        <!-- 样本量不足：一句话空态，不再展示画像图 -->
        <section v-if="summary.insufficientSample" class="panel gx-panel">
          <EmptyState
            :icon="TriangleAlert"
            tint="amber"
            :title="`有效行为 ${summary.sampleSize} 条，暂未达到 ${summary.sampleThreshold} 条的画像样本量`"
          >
            <el-button @click="showDetails()">查看行为明细</el-button>
          </EmptyState>
        </section>

        <template v-else>
          <div class="duo">
            <section class="panel gx-panel">
              <div class="panel-head">
                <h2>成员参与指数分布</h2>
                <span class="gx-chip gx-chip--neutral">{{ activeMembers.length }} 人有记录</span>
                <!-- docs/03 第七节：横向排行仅展示分布，标注「仅供参考」 -->
                <span class="gx-chip gx-chip--neutral">仅供参考</span>
                <button class="panel-more" type="button" @click="showDetails()">行为明细</button>
              </div>
              <ParticipationChart
                :option="distribution"
                label="成员参与指数分布柱状图"
                @select="selectBar"
              />
            </section>

            <section class="panel gx-panel">
              <div class="panel-head">
                <h2>成员六维画像</h2>
                <span v-if="selectedMember" class="gx-chip gx-chip--sky">
                  <UserLink :id="selectedMember.userId" :name="selectedMember.nickname">
                    <span>{{ selectedMember.nickname }}</span>
                  </UserLink>
                </span>
                <button
                  class="panel-more"
                  type="button"
                  @click="showDetails({ userId: selectedUserId })"
                >
                  行为明细
                </button>
              </div>
              <ParticipationChart v-if="radar" :option="radar" label="成员六维参与度雷达图" />
              <div class="dimension-grid">
                <button
                  v-for="item in selectedDimensions"
                  :key="item.key"
                  type="button"
                  :aria-label="`查看${item.label}明细`"
                  @click="showDetails({ userId: selectedUserId, dimension: item.key })"
                >
                  <span>{{ item.label }}</span>
                  <strong class="gx-num">
                    {{ ((item.value?.normalized ?? 0) * 100).toFixed(0) }}
                  </strong>
                </button>
              </div>
            </section>
          </div>

          <section class="panel gx-panel">
            <div class="panel-head">
              <h2>每周有效行为</h2>
              <span class="gx-chip gx-chip--teal">{{ summary.weekly.length }} 周</span>
              <button
                class="panel-more"
                type="button"
                @click="selectWeek(summary.weekly.length - 1)"
              >
                查看最近活跃周
              </button>
            </div>
            <ParticipationChart :option="weekly" label="每周有效行为趋势图" @select="selectWeek" />
          </section>

          <!-- docs/03 第七节：全部图表附带的固定说明文案 -->
          <p class="chart-disclaimer">{{ summary?.disclaimer ?? disclaimer }}</p>
        </template>

        <section class="panel gx-panel">
          <div class="panel-head">
            <h2>成员明细</h2>
            <span class="gx-chip gx-chip--neutral">
              {{ team?.name }} · {{ summary.memberCount }} 位成员
            </span>
            <button class="panel-more" type="button" @click="showDetails()">查看团队行为</button>
          </div>
          <el-table :data="summary.members" row-key="userId" max-height="420">
            <el-table-column label="成员" min-width="120">
              <template #default="{ row }">
                <UserLink :id="row.userId" :name="row.nickname">
                  <span>{{ row.nickname }}</span>
                </UserLink>
              </template>
            </el-table-column>
            <el-table-column label="综合参与指数（0–100）" min-width="155">
              <template #default="{ row }">
                <span v-if="row.index === null" class="muted">暂无有效记录</span>
                <span v-else class="gx-num">{{ (row.index * 100).toFixed(1) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="操作" min-width="100" align="right">
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  :aria-label="`查看 ${row.nickname} 的行为明细`"
                  @click="showDetails({ userId: row.userId })"
                >
                  行为明细
                </el-button>
              </template>
            </el-table-column>
          </el-table>
        </section>

        <ParticipationDetails
          v-model="detailsOpen"
          :team-id="summary.teamId"
          :filter="detailFilter"
          :dimensions="summary.dimensions"
          :members="summary.members"
          :weeks="summary.weekly"
        />
      </template>
    </template>

    <el-dialog
      v-model="weeklyReportOpen"
      title="本周参与度周报 · Markdown 预览"
      width="min(720px, calc(100vw - 32px))"
      destroy-on-close
    >
      <div class="weekly-report-preview" aria-label="Markdown 周报预览">
        <template v-for="(block, index) in weeklyReportBlocks" :key="index">
          <h2 v-if="block.type === 'heading' && block.level === 1">{{ block.text }}</h2>
          <h3 v-else-if="block.type === 'heading'">{{ block.text }}</h3>
          <ul v-else-if="block.type === 'list'">
            <li v-for="(item, itemIndex) in block.items" :key="itemIndex">{{ item }}</li>
          </ul>
          <blockquote v-else-if="block.type === 'quote'">{{ block.text }}</blockquote>
          <p v-else>{{ block.text }}</p>
        </template>
      </div>
      <details class="weekly-report-source">
        <summary>查看 Markdown 源文</summary>
        <pre>{{ weeklyReportMarkdown }}</pre>
      </details>
      <template #footer>
        <el-button @click="copyWeeklyReport">复制 Markdown</el-button>
        <el-button type="primary" @click="downloadWeeklyReport">下载 .md</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.member-picker {
  width: 160px;
}
.duo {
  display: grid;
  grid-template-columns: minmax(0, 1.07fr) minmax(0, 1fr);
  gap: 16px;
  min-width: 0;
}
/* 图表区的固定说明文案（docs/03 第七节）：一行淡字，不抢主视觉 */
.chart-disclaimer {
  margin: 2px 2px 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--gx-ink-3);
}
.muted {
  color: var(--gx-ink-4);
}
.dimension-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin-top: 10px;
}
.dimension-grid button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 8px 10px;
  min-width: 0;
  border: 0;
  border-radius: 10px;
  background: rgb(255 255 255 / 55%);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 74%);
  color: var(--gx-ink-2);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  transition: background-color 160ms ease;
}
.dimension-grid button:hover,
.dimension-grid button:focus-visible {
  background: rgb(37 99 235 / 8%);
}
.dimension-grid strong {
  color: var(--gx-cobalt);
}
.panel-more {
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}

.weekly-report-preview {
  display: grid;
  gap: 10px;
  max-height: min(60vh, 620px);
  overflow: auto;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.weekly-report-preview h2,
.weekly-report-preview h3,
.weekly-report-preview p,
.weekly-report-preview ul {
  margin: 0;
}
.weekly-report-preview h2 {
  font-size: 19px;
}
.weekly-report-preview h3 {
  margin-top: 8px;
  font-size: 16px;
}
.weekly-report-preview ul {
  display: grid;
  gap: 4px;
  padding-left: 22px;
}
.weekly-report-preview blockquote {
  margin: 0;
  padding: 8px 12px;
  border-left: 3px solid var(--el-border-color);
  background: var(--el-fill-color-light);
  color: var(--el-text-color-secondary);
}
.weekly-report-source {
  margin-top: 16px;
  color: var(--el-text-color-secondary);
}
.weekly-report-source summary {
  cursor: pointer;
}
.weekly-report-source pre {
  max-height: 240px;
  overflow: auto;
  padding: 12px;
  border-radius: var(--gx-r-sm);
  background: rgb(95 106 142 / 9%);
  color: var(--el-text-color-primary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

@media (max-width: 1120px) {
  .duo {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 720px) {
  .dimension-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
