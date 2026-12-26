import { computed, type ComputedRef } from 'vue'
import { DASH, DETAIL_PARENT, LAYER_LABEL, navItemOf, resolveLayer, type Layer } from './nav'
import { TINTS } from './tints'
import { useOptionalRoute, useScope } from './useScope'

// 位置模型：现在在「个人 › 课题组 › 项目」的哪一层、哪一个对象里、哪一页上。
// 顶栏面包屑与侧栏的树都从这里取，两处说的永远是同一件事。

export interface TrailNode {
  key: string
  layer: Layer
  label: string
  /** 课题组 / 项目自己的色相圆点 */
  tint: string
  /** 这一层对象的主页；带作用域却没有具体对象时是「全部…」，没有主页 */
  to: string | null
}

export interface Crumb {
  label: string
  to: string | null
  tint?: string
}

export interface Trail {
  layer: Layer
  /** 从个人到当前所在层，一层一个；永远以「首页」开头 */
  nodes: TrailNode[]
  /** 当前页不是最深层对象的主页时，面包屑里补在后面的页（详情页先补它的上级页） */
  pages: Crumb[]
  /** 最深层那个对象的 key：侧栏里它展开，祖先收起 */
  currentKey: string
  /** 往上一级去哪：最后一个还能点的面包屑，再没有就回首页 */
  parentTo: string
}

export function useTrail(): ComputedRef<Trail> {
  const scope = useScope()
  const route = useOptionalRoute()

  return computed<Trail>(() => {
    const layer = resolveLayer(route)
    const nodes: TrailNode[] = [
      { key: 'me', layer: 'me', label: DASH.me.title, tint: '', to: '/home' }
    ]
    // 「全部项目」直接挂在首页下面：中间不再垫一层「全部课题组」
    if (layer === 'team' || (layer === 'project' && scope.project.value)) {
      const team = scope.team.value
      nodes.push(
        team
          ? {
              key: `team-${team.id}`,
              layer: 'team',
              label: team.name,
              tint: TINTS[team.tint].dot,
              to: `/teams/${team.id}`
            }
          : {
              key: 'all-teams',
              layer: 'team',
              label: `全部${LAYER_LABEL.team}`,
              tint: '',
              to: null
            }
      )
    }
    if (layer === 'project') {
      const project = scope.project.value
      nodes.push(
        project
          ? {
              key: `project-${project.id}`,
              layer: 'project',
              label: project.name,
              tint: TINTS[project.tint].dot,
              to: `/projects/${project.id}`
            }
          : {
              key: 'all-projects',
              layer: 'project',
              label: `全部${LAYER_LABEL.project}`,
              tint: '',
              to: null
            }
      )
    }

    const name = String(route?.name ?? '')
    const pages: Crumb[] = []
    if (name !== DASH[layer].name) {
      const parent = DETAIL_PARENT[name]
      if (parent) pages.push({ label: parent.title, to: parent.to })
      // 与侧栏入口同一个名字；不在侧栏里的页面（私信、通知、他人主页……）用路由标题
      pages.push({
        label: navItemOf(route, layer)?.title ?? String(route?.meta?.title ?? ''),
        to: null
      })
    }

    let parentTo = '/home'
    for (const crumb of [...nodes, ...pages]) if (crumb.to) parentTo = crumb.to

    return { layer, nodes, pages, currentKey: nodes[nodes.length - 1].key, parentTo }
  })
}
