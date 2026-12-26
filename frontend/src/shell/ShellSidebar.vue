<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ChevronRight, LogOut } from '@lucide/vue'
import BrandMark from '@/components/glass/BrandMark.vue'
import AvatarFace from '@/components/glass/AvatarFace.vue'
import { ICONS } from '@/components/glass/icons'
import { useUserStore } from '@/store/user'
import { useScopeStore } from '@/store/scope'
import { TINTS } from './tints'
import {
  DASH,
  DETAIL_PARENT,
  LAYER_NAV,
  scopedPath,
  type Layer,
  type ScopeValues,
  type SideItem
} from './nav'
import { useMe } from './useMe'
import { useTrail } from './useTrail'

// 全站侧栏：一棵固定的三层树（首页 › 课题组 › 项目），当前所在的那个节点展开露出它的页面，
// 其余节点收成一行；品牌与账号区在上下两端
const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const scopeStore = useScopeStore()
const { me, name } = useMe()
const trail = useTrail()

/** 树上三层节点各自的图标：首页 / 课题组 / 项目，一眼分清这一行是哪一层 */
const NODE_ICON: Record<Layer, string> = { me: 'House', team: 'Users', project: 'FolderKanban' }

/** 树上的一个节点：个人 / 一个课题组 / 一个项目，或者带作用域却没有具体对象时的「全部…」 */
interface TreeNode {
  key: string
  layer: Layer
  label: string
  /** 这个对象的主页；「全部…」没有主页 */
  to: string | null
  icon: string
  tint: string
  /** 这一层自己的页面，入口已带上这个节点的作用域 */
  pages: SideItem[]
  children: TreeNode[]
}

function layerPages(layer: Layer, scope: ScopeValues): SideItem[] {
  return LAYER_NAV[layer].flatMap((group) =>
    group.items.map((item): SideItem => ({
      key: item.key,
      title: item.title,
      icon: item.icon,
      to: scopedPath(item.path, item.scope, item.query, scope)
    }))
  )
}

const tree = computed<TreeNode[]>(() => {
  const current = trail.value
  const root: TreeNode = {
    key: 'me',
    layer: 'me',
    label: DASH.me.title,
    to: '/home',
    icon: DASH.me.icon,
    tint: '',
    pages: layerPages('me', {}),
    children: []
  }
  // 只在当前就落在「全部…」上时出现：页面照旧列全部，但树里也有它的位置
  if (current.currentKey === 'all-teams') {
    root.children.push({
      key: 'all-teams',
      layer: 'team',
      label: trail.value.nodes[1].label,
      to: null,
      icon: NODE_ICON.team,
      tint: '',
      pages: layerPages('team', {}),
      children: []
    })
  }
  if (current.currentKey === 'all-projects') {
    root.children.push({
      key: 'all-projects',
      layer: 'project',
      label: trail.value.nodes[trail.value.nodes.length - 1].label,
      to: null,
      icon: NODE_ICON.project,
      tint: '',
      pages: layerPages('project', {}),
      children: []
    })
  }
  for (const team of scopeStore.teams) {
    const teamScope = { teamId: team.id }
    root.children.push({
      key: `team-${team.id}`,
      layer: 'team',
      label: team.name,
      to: `/teams/${team.id}`,
      icon: NODE_ICON.team,
      tint: TINTS[team.tint].dot,
      pages: layerPages('team', teamScope),
      children: scopeStore.projectsOf(team.id).map((project) => ({
        key: `project-${project.id}`,
        layer: 'project' as Layer,
        label: project.name,
        to: `/projects/${project.id}`,
        icon: NODE_ICON.project,
        tint: TINTS[project.tint].dot,
        pages: layerPages('project', { projectId: project.id }),
        children: []
      }))
    })
  }
  return [root]
})

// 展开：当前所在的节点始终展开；其余节点点箭头就地展开 / 收起，不用先跳去它的主页
const opened = ref(new Set<string>())
function isOpen(node: TreeNode): boolean {
  return opened.value.has(node.key) || node.key === trail.value.currentKey
}
function toggle(key: string): void {
  const next = new Set(opened.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  opened.value = next
}

type Row =
  | {
      key: string
      kind: 'node'
      depth: number
      node: TreeNode
      open: boolean
      current: boolean
      on: boolean
    }
  | { key: string; kind: 'page'; depth: number; item: SideItem; on: boolean }

const readParam = (source: Record<string, unknown> | undefined, key: string): string | null => {
  const value = source?.[key]
  return typeof value === 'string' && value ? value : null
}

/**
 * 某一行入口是不是当前页：路径相同，作用域也相同。
 * 同一个页面在两层各有一个入口（首页的「协作消息」/ 项目的「讨论」，「待我审批」/「审批」），
 * 只比路径的话点哪个都亮另一个——所以带课题组 / 项目参数的入口要求地址栏上就是那个课题组 / 项目，
 * 不带参数的入口（个人层、「全部…」）要求地址栏上没有参数。详情页高亮它的上级页。
 */
function isActive(to: string): boolean {
  const [path, search = ''] = to.split('?')
  const parent = DETAIL_PARENT[String(route.name)]
  const samePage = route.path === path || Boolean(parent && parent.to.split('?')[0] === path)
  if (!samePage) return false
  const link = new URLSearchParams(search)
  const teamId = readParam(route.query, 'teamId')
  const projectId = readParam(route.query, 'projectId')
  if (link.has('teamId')) return link.get('teamId') === teamId
  if (link.has('projectId')) return link.get('projectId') === projectId
  return !teamId && !projectId
}

/**
 * 树拍平成行。高亮只有一块：落在当前页那一行；当前页就是某个节点的主页、
 * 或者这一页不在树里（私信、通知……）时，落在当前所在的节点行上。
 */
const rows = computed<Row[]>(() => {
  const out: Row[] = []
  const currentKey = trail.value.currentKey
  // 从首页到当前节点这条路径上的节点：它们即使收起，也要露出通往当前节点的下一层
  const onPath = new Set(trail.value.nodes.map((node) => node.key))
  const walk = (node: TreeNode, depth: number): void => {
    const open = isOpen(node)
    const current = node.key === currentKey
    out.push({ key: node.key, kind: 'node', depth, node, open, current, on: false })
    // 页面行只在展开时出现；下一层节点在展开时、或本节点在当前路径上时出现
    if (open) {
      for (const item of node.pages) {
        out.push({
          key: `${node.key}/${item.key}`,
          kind: 'page',
          depth,
          item,
          on: isActive(item.to)
        })
      }
    }
    if (open || onPath.has(node.key)) {
      for (const child of node.children) walk(child, depth + 1)
    }
  }
  for (const root of tree.value) walk(root, 0)
  const pageOn = out.some((row) => row.kind === 'page' && row.on)
  return out.map((row) =>
    row.kind === 'node' && row.current && !pageOn ? { ...row, on: true } : row
  )
})

// 缩进：每深一层 14px；页面行再让出箭头的位置，对齐在节点名字下面
const pad = (depth: number, page = false): string => `${12 + depth * 14 + (page ? 24 : 0)}px`

// 滑动高亮块：一块跟着当前入口移动的底色。同一棵树里换页时滑过去；
// 换了层、行整体重排时直接落位，不从已经不存在的旧位置飞过来
const nav = ref<HTMLElement | null>(null)
const mark = ref({ x: 0, y: 0, w: 0, h: 0, show: false })
const markJump = ref(false)
let lastOn: HTMLElement | null = null
function place(): void {
  const el = nav.value?.querySelector<HTMLElement>('.side-item.is-on')
  if (!el) {
    mark.value = { ...mark.value, show: false }
    lastOn = null
    return
  }
  markJump.value = el !== lastOn && lastOn !== null && !lastOn.isConnected
  mark.value = {
    x: el.offsetLeft,
    y: el.offsetTop,
    w: el.offsetWidth,
    h: el.offsetHeight,
    show: true
  }
  lastOn = el
  if (markJump.value) requestAnimationFrame(() => (markJump.value = false))
  // 窄屏下导航条横向滚动，把当前入口带回视野
  if (nav.value && nav.value.scrollWidth > nav.value.clientWidth) {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}
watch([() => route.fullPath, rows], () => void nextTick(place), { deep: true })
let observer: ResizeObserver | null = null
onMounted(() => {
  place()
  observer = new ResizeObserver(place)
  if (nav.value) observer.observe(nav.value)
  void document.fonts?.ready.then(place).catch(() => {})
})
onBeforeUnmount(() => observer?.disconnect())

function logout(): void {
  userStore.reset()
  void router.replace('/welcome')
}
</script>

<template>
  <aside class="side gx-panel">
    <router-link class="side-brand" to="/home" aria-label="Labloom 首页">
      <BrandMark :size="30" />
    </router-link>

    <nav ref="nav" class="side-nav" aria-label="所在位置与功能">
      <i
        class="side-mark"
        :class="{ 'is-hidden': !mark.show, 'is-jump': markJump }"
        :style="{
          transform: `translate(${mark.x}px, ${mark.y}px)`,
          width: `${mark.w}px`,
          height: `${mark.h}px`
        }"
        aria-hidden="true"
      ></i>
      <template v-for="row in rows" :key="row.key">
        <!-- 节点行：箭头就地展开 / 收起，名字是它的主页 -->
        <div
          v-if="row.kind === 'node'"
          class="side-item side-node"
          :class="{
            'is-on': row.on,
            'is-current': row.current,
            'is-open': row.open,
            'is-root': row.depth === 0
          }"
          :style="{ '--pad': pad(row.depth) }"
        >
          <button
            type="button"
            class="side-twist"
            :aria-expanded="row.open"
            :aria-label="`${row.open ? '收起' : '展开'}${row.node.label}`"
            @click="toggle(row.node.key)"
          >
            <ChevronRight :size="14" aria-hidden="true" />
          </button>
          <router-link v-if="row.node.to" class="side-link" :to="row.node.to">
            <component
              :is="ICONS[row.node.icon]"
              :size="16"
              class="side-node-icon"
              :style="row.node.tint ? { color: row.node.tint } : undefined"
              aria-hidden="true"
            />
            <span>{{ row.node.label }}</span>
          </router-link>
          <span v-else class="side-link">
            <component
              :is="ICONS[row.node.icon]"
              :size="16"
              class="side-node-icon"
              aria-hidden="true"
            />
            <span>{{ row.node.label }}</span>
          </span>
        </div>
        <!-- 页面行 -->
        <router-link
          v-else
          class="side-item side-page"
          :class="{ 'is-on': row.on }"
          :style="{
            '--pad': pad(row.depth, true),
            '--guide': `${12 + (row.depth + 1) * 14 + 9}px`
          }"
          :to="row.item.to"
        >
          <component
            v-if="row.item.icon"
            :is="ICONS[row.item.icon]"
            :size="16"
            aria-hidden="true"
          />
          <span>{{ row.item.title }}</span>
        </router-link>
      </template>
    </nav>

    <div class="side-user">
      <router-link class="side-me" to="/profile" title="个人主页">
        <AvatarFace :name="name" :avatar="me?.avatar" :size="34" />
        <span class="side-me-text">
          <b>{{ name }}</b>
          <em v-if="me?.username">@{{ me.username }}</em>
        </span>
        <ChevronRight :size="15" class="side-me-arrow" aria-hidden="true" />
      </router-link>
      <div class="side-actions">
        <router-link to="/profile/settings" class="side-action">账号与安全</router-link>
        <button type="button" class="side-action side-logout" @click="logout">
          <LogOut :size="13" aria-hidden="true" />
          退出登录
        </button>
      </div>
    </div>
  </aside>
</template>

<style scoped src="./shell-sidebar.css"></style>
