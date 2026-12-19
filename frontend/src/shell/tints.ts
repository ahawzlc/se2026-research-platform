// 课题组色：侧栏圆点、课题组条与项目卡封面条共用，颜色即「属于哪个课题组」

export type Tint = 'cobalt' | 'violet' | 'teal'

export interface TintSet {
  dot: string
  soft: string
  ink: string
  cover: string
}

export const TINTS: Record<Tint, TintSet> = {
  cobalt: {
    dot: '#2563eb',
    soft: 'rgb(37 99 235 / 12%)',
    ink: '#1d4ed8',
    cover: 'linear-gradient(90deg, #2563eb, #38bdf8)'
  },
  violet: {
    dot: '#8b7cf6',
    soft: 'rgb(139 124 246 / 16%)',
    ink: '#5b21b6',
    cover: 'linear-gradient(90deg, #8b7cf6, #4f46e5)'
  },
  teal: {
    dot: '#2dd4bf',
    soft: 'rgb(45 212 191 / 16%)',
    ink: '#0f766e',
    cover: 'linear-gradient(90deg, #2dd4bf, #38bdf8)'
  }
}

export const TINT_KEYS: Tint[] = ['cobalt', 'violet', 'teal']

/** 课题组多于三种时循环取色；按 id 取保证同一个组每次同色 */
export const tintOf = (id: string): Tint => {
  let sum = 0
  for (const ch of id) sum = (sum * 31 + ch.charCodeAt(0)) % 9973
  return TINT_KEYS[sum % TINT_KEYS.length]
}

export type Role = '组长' | '管理员' | '成员'

export const ROLE_LABELS: Record<string, Role> = {
  owner: '组长',
  admin: '管理员',
  member: '成员'
}

export const roleLabel = (role: string): Role => ROLE_LABELS[role] ?? '成员'

export const ROLE_CLS: Record<Role, string> = {
  组长: 'gx-chip--cobalt',
  管理员: 'gx-chip--violet',
  成员: 'gx-chip--neutral'
}
