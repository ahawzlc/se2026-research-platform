/**
 * 在指定环境上创建「演示·AI 教育课题组」全套演示账号与演示数据。
 *
 * 用法：node scripts/seed-demo-full.mjs
 * 默认为生产环境（http://82.156.156.94/api/v1）；可用环境变量覆盖：
 *   BASE_URL=http://localhost:8080/api/v1 node scripts/seed-demo-full.mjs
 *
 * 特点：
 *   - 只依赖 Node 18+ 原生 fetch / FormData / Blob，无需 npm 依赖；
 *   - 可重复执行：已存在的账号/课题组/项目/任务/里程碑/会议/成果/文献/帖子/消息会复用或跳过；
 *   - 每个业务步骤独立 try/catch，单步失败只打印 ✗ 并继续，不中断后续步骤；
 *   - 每个账号只登录一次（认证接口单 IP 每分钟 20 次限流），token 全程复用；
 *   - 保留若干 pending 项（项目 B 立项、成果上报、好友申请、社区招募帖）供现场演示审批/申请流程。
 */
const BASE = process.env.BASE_URL || 'http://82.156.156.94/api/v1'

// 演示账号统一密码；可用 SEED_PASSWORD 覆盖（与 scripts/dogfooding 同名变量）
const PASSWORD = process.env.SEED_PASSWORD || 'Demo12345!'

const TEAM_NAME = '演示·AI 教育课题组'
const TEAM_DESCRIPTION = '演示用课题组：覆盖项目、任务、会议、成果、文献与社区协作全流程'

const PROJECT_A_NAME = '智慧课堂问答系统'
const PROJECT_B_NAME = '学术文献检索助手'

const MEETING_FUTURE_TITLE = '项目周例会·问答原型演示'
const MEETING_ENDED_TITLE = '项目复盘会·需求评审'

const ACHIEVEMENT_PAPER_TITLE = '大模型驱动的课堂问答系统设计与实现'
const ACHIEVEMENT_PENDING_TITLE = '课堂问答系统原型 v1.0'

const LITERATURE_1_TITLE = '大语言模型教育应用研究综述'
const LITERATURE_2_TITLE = 'Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks'

const COMMUNITY_POST_TITLE = '招募：AI 教育方向兴趣小组（演示）'
const COMMUNITY_POST_CONTENT =
  '我们正在筹备 AI 教育方向兴趣小组，围绕课堂问答、学习分析与智能助教开展小范围探索。' +
  '欢迎对教育科技与人工智能交叉方向感兴趣的同学加入，一起读论文、做原型、参加竞赛。'

const MEETING_MINUTES = [
  '## 主题',
  '智慧课堂问答系统需求评审复盘',
  '',
  '## 结论',
  '一期聚焦课堂问答检索与教师端展示，先完成可演示原型，再进入课堂试点。',
  '',
  '## 待办',
  '- [ ] 整理课堂问答高频问题清单',
  '- [ ] 输出一期原型验收标准',
].join('\n')

const ACCOUNTS = [
  {
    key: 'leader',
    username: 'demo_leader',
    nickname: '李组长',
    bio: '演示账号：课题组组长视角，覆盖审批与统计',
  },
  {
    key: 'admin',
    username: 'demo_admin',
    nickname: '王管理员',
    bio: '演示账号：同组管理员视角，覆盖项目与会议管理',
  },
  {
    key: 'member',
    username: 'demo_member',
    nickname: '张成员',
    bio: '演示账号：普通成员视角，覆盖任务执行与协作',
  },
  {
    key: 'newbie',
    username: 'demo_newbie',
    nickname: '赵新同学',
    bio: '演示账号：新用户视角，演示广场申请与邀请码入组',
  },
]

const ctx = {
  users: {},
  failures: [],
  teamId: null,
  projectA: null,
  projectB: null,
  tasks: {},
  meetings: {},
  achievements: {},
  literatures: [],
  conversations: {},
  communityPost: null,
}

class ApiError extends Error {
  constructor(path, code, message) {
    super(message)
    this.name = 'ApiError'
    this.path = path
    this.code = code
  }
}

async function call(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    // headers 要在 options 之后合并：options.headers 里只带 Authorization，
    // 若让它整体覆盖会丢掉 Content-Type，服务端拿不到 JSON body。
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  })
  let body
  try {
    body = await res.json()
  } catch {
    throw new ApiError(path, res.status, `非 JSON 响应（HTTP ${res.status}）`)
  }
  if (body.code !== 0) {
    throw new ApiError(path, body.code, body.message)
  }
  return body.data
}

async function uploadFile(token, filename, content) {
  const form = new FormData()
  form.append('file', new Blob([content], { type: 'text/plain' }), filename)
  const res = await fetch(`${BASE}/files/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  })
  let body
  try {
    body = await res.json()
  } catch {
    throw new ApiError('/files/upload', res.status, `非 JSON 响应（HTTP ${res.status}）`)
  }
  if (body.code !== 0) {
    throw new ApiError('/files/upload', body.code, body.message)
  }
  return body.data
}

function auth(token) {
  return { Authorization: `Bearer ${token}` }
}

function formatError(e) {
  return `${e?.code ?? 'ERR'} ${e?.message ?? String(e)}`
}

function recordFailure(label, e) {
  const detail = formatError(e)
  ctx.failures.push({ label, detail })
  console.log(`✗ ${label}: ${detail}`)
}

/** 顶层业务步骤：失败打印 ✗ 并继续 */
async function runStep(name, fn) {
  try {
    await fn()
  } catch (e) {
    recordFailure(name, e)
  }
}

/** 步骤内部的单个子项：失败打印 ✗ 但不中断同一步骤的其余子项 */
async function attempt(label, fn) {
  try {
    return await fn()
  } catch (e) {
    recordFailure(label, e)
    return null
  }
}

function need(value, label) {
  if (value === undefined || value === null) {
    const e = new Error(`缺少前置数据：${label}`)
    e.code = 'PRECOND'
    throw e
  }
  return value
}

// ---------------------------------------------------------------- 时间格式

const CN_OFFSET_MS = 8 * 60 * 60 * 1000

function pad2(value) {
  return value < 10 ? `0${value}` : String(value)
}

/** 当前北京时间的年月日（月份保持 0 起，便于 Date.UTC） */
function beijingDateParts(date = new Date()) {
  const shifted = new Date(date.getTime() + CN_OFFSET_MS)
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth(),
    d: shifted.getUTCDate(),
  }
}

/** 北京日期 yyyy-MM-dd，相对今天偏移 days 天 */
function beijingDateOffset(days) {
  const { y, m, d } = beijingDateParts()
  const target = new Date(Date.UTC(y, m, d + days))
  return `${target.getUTCFullYear()}-${pad2(target.getUTCMonth() + 1)}-${pad2(target.getUTCDate())}`
}

/** 北京时间 yyyy-MM-dd HH:mm:ss，相对今天偏移 days 天的 hour:minute:second */
function beijingDateTimeOffset(days, hour, minute = 0, second = 0) {
  const { y, m, d } = beijingDateParts()
  // 北京墙钟时间换算为 UTC 瞬间：减去 8 小时
  const utcInstant = new Date(Date.UTC(y, m, d + days, hour - 8, minute, second))
  const shifted = new Date(utcInstant.getTime() + CN_OFFSET_MS)
  return (
    `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())} ` +
    `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}:${pad2(shifted.getUTCSeconds())}`
  )
}

// ---------------------------------------------------------------- 账号

async function ensureUser(username, nickname, bio) {
  try {
    await call('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password: PASSWORD, nickname }),
    })
    console.log(`✓ 注册 ${username}`)
  } catch (e) {
    console.log(`· ${username} 注册跳过（视为已存在）：${e.message}`)
  }

  // 每个账号只登录一次，后续所有请求复用这个 token
  const loginOut = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password: PASSWORD }),
  })
  const token = loginOut.token

  await call('/users/me', {
    method: 'PUT',
    headers: auth(token),
    body: JSON.stringify({ nickname, bio }),
  })
  const me = await call('/users/me', { headers: auth(token) })
  const id = me?.id ?? loginOut?.user?.id
  const uid = me?.publicUid ?? loginOut?.user?.publicUid
  if (!id || !uid) {
    throw new Error('/users/me 返回缺少 id 或 publicUid')
  }
  return { username, nickname, password: PASSWORD, token, id, uid }
}

// ---------------------------------------------------------------- 通用查找

async function findProject(user, name) {
  const data = await call(`/projects?keyword=${encodeURIComponent(name)}&size=100`, {
    headers: auth(user.token),
  })
  return (data?.list ?? []).find((p) => p.name === name) ?? null
}

// ---------------------------------------------------------------- 1. 课题组

async function stepTeam() {
  const leader = need(ctx.users.leader, 'demo_leader')
  const admin = need(ctx.users.admin, 'demo_admin')
  const member = need(ctx.users.member, 'demo_member')

  const myTeams = await call('/teams/my', { headers: auth(leader.token) })
  let team = (myTeams ?? []).find((t) => t.name === TEAM_NAME)
  let inviteCode

  if (team) {
    const codeRes = await call(`/teams/${team.id}/invite-code`, {
      headers: auth(leader.token),
    })
    inviteCode = codeRes.inviteCode
    console.log(`· 课题组「${TEAM_NAME}」已存在，复用（id=${team.id}，角色=${team.role}）`)
  } else {
    const created = await call('/teams', {
      method: 'POST',
      headers: auth(leader.token),
      body: JSON.stringify({ name: TEAM_NAME, description: TEAM_DESCRIPTION }),
    })
    team = created
    inviteCode = created.inviteCode
    console.log(`✓ 创建课题组「${team.name}」（id=${team.id}，邀请码=${inviteCode}）`)
  }
  ctx.teamId = team.id

  for (const [label, user] of [
    ['demo_admin', admin],
    ['demo_member', member],
  ]) {
    const mine = await call('/teams/my', { headers: auth(user.token) })
    if ((mine ?? []).some((t) => t.id === team.id)) {
      console.log(`· ${label} 已在课题组中`)
    } else {
      await call('/teams/join', {
        method: 'POST',
        headers: auth(user.token),
        body: JSON.stringify({ inviteCode }),
      })
      console.log(`✓ ${label} 凭邀请码加入课题组`)
    }
  }

  await call(`/teams/${team.id}/members/${admin.id}/role`, {
    method: 'PUT',
    headers: auth(leader.token),
    body: JSON.stringify({ role: 'admin' }),
  })
  console.log(`✓ 已将 ${admin.username} 设为课题组管理员（role=admin）`)
}

// ---------------------------------------------------------------- 2. 项目 A（创建 → 通过审批 → active → 加成员）

async function stepProjectA() {
  const leader = need(ctx.users.leader, 'demo_leader')
  const admin = need(ctx.users.admin, 'demo_admin')
  const member = need(ctx.users.member, 'demo_member')
  const teamId = need(ctx.teamId, '课题组')

  let project = await findProject(admin, PROJECT_A_NAME)
  if (!project) {
    project = await call('/projects', {
      method: 'POST',
      headers: auth(admin.token),
      body: JSON.stringify({
        name: PROJECT_A_NAME,
        description: '面向中小学课堂场景的智能问答与教学辅助系统',
        teamId,
        startDate: beijingDateOffset(0),
        endDate: beijingDateOffset(60),
        submitApproval: true,
        approverId: leader.id,
      }),
    })
    console.log(`✓ 创建项目 A「${project.name}」（id=${project.id}），已提交立项审批 → ${leader.nickname}`)
  } else {
    console.log(
      `· 项目 A「${project.name}」已存在，复用（id=${project.id}，approvalStatus=${project.approvalStatus}，status=${project.status}）`,
    )
  }

  if (project.approvalStatus !== 'approved') {
    const approvals = await call('/approvals?box=inbox&size=100', {
      headers: auth(leader.token),
    })
    const appr = (approvals?.list ?? []).find(
      (a) => a.type === 'project_founding' && a.ref?.id === project.id,
    )
    if (!appr) {
      throw new Error(`未找到项目 A 的立项审批单（approvalStatus=${project.approvalStatus}）`)
    }
    if (appr.status === 'pending') {
      await call(`/approvals/${appr.id}/decide`, {
        method: 'PUT',
        headers: auth(leader.token),
        body: JSON.stringify({ decision: 'approved', comment: '演示：立项材料齐全，同意立项' }),
      })
      console.log(`✓ ${leader.nickname} 通过项目 A 立项审批（approvalId=${appr.id}）`)
    } else {
      console.log(`· 项目 A 审批单状态为 ${appr.status}，跳过 decide`)
    }
  } else {
    console.log('· 项目 A 已通过立项审批，跳过 decide')
  }

  project = await call(`/projects/${project.id}`, { headers: auth(admin.token) })
  if (project.approvalStatus === 'approved' && project.status !== 'active') {
    project = await call(`/projects/${project.id}`, {
      method: 'PUT',
      headers: auth(admin.token),
      body: JSON.stringify({ status: 'active' }),
    })
    console.log(`✓ 项目 A 状态置为 active（approvalStatus=${project.approvalStatus}）`)
  } else {
    console.log(
      `· 项目 A 状态无需变更（approvalStatus=${project.approvalStatus}，status=${project.status}）`,
    )
  }

  const members = await call(`/projects/${project.id}/members`, {
    headers: auth(admin.token),
  })
  if ((members ?? []).some((m) => m.userId === member.id)) {
    console.log(`· ${member.username} 已在项目 A 成员中`)
  } else {
    await call(`/projects/${project.id}/members`, {
      method: 'POST',
      headers: auth(admin.token),
      body: JSON.stringify({ userId: member.id }),
    })
    console.log(`✓ 已将 ${member.username} 加入项目 A`)
  }

  ctx.projectA = project
}

// ---------------------------------------------------------------- 11. 项目 B（保持 pending）

async function stepProjectB() {
  const leader = need(ctx.users.leader, 'demo_leader')
  const admin = need(ctx.users.admin, 'demo_admin')
  const teamId = need(ctx.teamId, '课题组')

  let project = await findProject(admin, PROJECT_B_NAME)
  if (!project) {
    project = await call('/projects', {
      method: 'POST',
      headers: auth(admin.token),
      body: JSON.stringify({
        name: PROJECT_B_NAME,
        description: '面向科研场景的文献检索、聚类与阅读助手',
        teamId,
        startDate: beijingDateOffset(7),
        endDate: beijingDateOffset(90),
        submitApproval: true,
        approverId: leader.id,
      }),
    })
    console.log(
      `✓ 创建项目 B「${project.name}」（id=${project.id}），保持待审批（approvalStatus=${project.approvalStatus}）`,
    )
  } else {
    console.log(
      `· 项目 B「${project.name}」已存在，复用（id=${project.id}，approvalStatus=${project.approvalStatus}）`,
    )
    if (project.approvalStatus === 'approved') {
      console.log('! 提示：项目 B 当前已审批通过，脚本不会将其回退为 pending')
    }
  }

  ctx.projectB = project
}

// ---------------------------------------------------------------- 3. 项目 A 任务与评论

async function stepTasks() {
  const admin = need(ctx.users.admin, 'demo_admin')
  const member = need(ctx.users.member, 'demo_member')
  const projectA = need(ctx.projectA, '项目 A')

  const listData = await call(`/tasks?projectId=${projectA.id}&size=100`, {
    headers: auth(admin.token),
  })
  const existingByTitle = new Map((listData?.list ?? []).map((t) => [t.title, t]))

  const specs = [
    {
      key: 'todoMember',
      title: '调研智慧课堂典型问答场景',
      description: '收集课堂高频提问与教师答疑流程，形成场景清单',
      status: 'todo',
      priority: 'high',
      dueDate: beijingDateOffset(3),
      assigneeIds: [member.id],
    },
    {
      key: 'todoUnassigned',
      title: '梳理课堂问答语料与标注规范',
      description: '整理示例语料并约定标注规范',
      status: 'todo',
      priority: 'medium',
      dueDate: beijingDateOffset(5),
      assigneeIds: [],
    },
    {
      key: 'doing',
      title: '实现问答检索与提示词编排原型',
      description: '完成检索召回与提示词模板编排的原型实现',
      status: 'doing',
      priority: 'high',
      dueDate: beijingDateOffset(7),
      assigneeIds: [admin.id, member.id],
    },
    {
      key: 'doneAdmin',
      title: '完成系统需求分析与原型评审',
      description: '输出需求分析文档并完成组内原型评审',
      status: 'done',
      priority: 'medium',
      dueDate: beijingDateOffset(-6),
      assigneeIds: [admin.id],
    },
    {
      key: 'doneMember',
      title: '搭建前后端联调环境并完成首轮演示',
      description: '打通前后端联调环境，完成首轮功能演示',
      status: 'done',
      priority: 'low',
      dueDate: beijingDateOffset(-2),
      assigneeIds: [member.id],
    },
  ]

  for (const spec of specs) {
    await attempt(`任务「${spec.title}」`, async () => {
      let task = existingByTitle.get(spec.title)
      if (!task) {
        const body = {
          projectId: projectA.id,
          title: spec.title,
          description: spec.description,
          priority: spec.priority,
          dueDate: spec.dueDate,
        }
        if (spec.assigneeIds.length > 0) {
          body.assigneeIds = spec.assigneeIds
        }
        task = await call('/tasks', {
          method: 'POST',
          headers: auth(admin.token),
          body: JSON.stringify(body),
        })
        console.log(
          `✓ 创建任务「${spec.title}」（id=${task.id}，status=${task.status}，priority=${task.priority}）`,
        )
      } else {
        console.log(`· 任务「${spec.title}」已存在，复用（id=${task.id}，status=${task.status}）`)
      }

      // 新建时默认 todo；目标为 doing / done 时通过状态流转接口推进，
      // 使 done 任务产生 task_done 埋点（已有任务不重复触发）。
      const shouldAdvance =
        spec.status === 'done'
          ? task.status !== 'done'
          : spec.status === 'doing' && task.status === 'todo'
      if (shouldAdvance) {
        task = await call(`/tasks/${task.id}/status`, {
          method: 'PUT',
          headers: auth(admin.token),
          body: JSON.stringify({ status: spec.status }),
        })
        console.log(`  ↳ 任务状态流转为 ${spec.status}（id=${task.id}）`)
      }
      ctx.tasks[spec.key] = task
    })
  }

  const targetTask = ctx.tasks.doing
  if (!targetTask) {
    console.log('· 未找到用于添加评论的进行中任务，跳过评论')
    return
  }

  const comments = await call(`/tasks/${targetTask.id}/comments`, {
    headers: auth(admin.token),
  })
  const commentSpecs = [
    { sender: admin, content: '提示词模板我先放到共享文档了，明天一起对一下。' },
    { sender: member, content: '收到，我补充三条课堂问答测试样例。' },
  ]
  for (const spec of commentSpecs) {
    await attempt(`任务评论（${spec.sender.username}）`, async () => {
      const exists = (comments ?? []).some(
        (m) => m.senderId === spec.sender.id && m.content === spec.content,
      )
      if (exists) {
        console.log(`· 任务评论已存在，跳过（${spec.sender.username}）`)
        return
      }
      await call(`/tasks/${targetTask.id}/comments`, {
        method: 'POST',
        headers: auth(spec.sender.token),
        body: JSON.stringify({ content: spec.content }),
      })
      console.log(`✓ ${spec.sender.username} 在任务「${targetTask.title}」发表评论`)
    })
  }
}

// ---------------------------------------------------------------- 4. 项目 A 里程碑

async function stepMilestones() {
  const admin = need(ctx.users.admin, 'demo_admin')
  const projectA = need(ctx.projectA, '项目 A')

  const existing = await call(`/projects/${projectA.id}/milestones`, {
    headers: auth(admin.token),
  })
  const existingByName = new Map((existing ?? []).map((m) => [m.name, m]))

  const specs = [
    {
      name: '需求分析与方案评审',
      dueDate: beijingDateOffset(-5),
      status: 'done',
    },
    {
      name: '问答原型联调与课堂试点',
      dueDate: beijingDateOffset(14),
      status: 'pending',
    },
  ]

  for (const spec of specs) {
    await attempt(`里程碑「${spec.name}」`, async () => {
      let milestone = existingByName.get(spec.name)
      if (!milestone) {
        milestone = await call('/milestones', {
          method: 'POST',
          headers: auth(admin.token),
          body: JSON.stringify({
            projectId: projectA.id,
            name: spec.name,
            dueDate: spec.dueDate,
          }),
        })
        console.log(
          `✓ 创建里程碑「${spec.name}」（id=${milestone.id}，status=${milestone.status}）`,
        )
      } else {
        console.log(
          `· 里程碑「${spec.name}」已存在，复用（id=${milestone.id}，status=${milestone.status}）`,
        )
      }

      if (spec.status === 'done' && milestone.status !== 'done') {
        milestone = await call(`/milestones/${milestone.id}`, {
          method: 'PUT',
          headers: auth(admin.token),
          body: JSON.stringify({ status: 'done' }),
        })
        console.log(`  ↳ 里程碑置为 done（id=${milestone.id}）`)
      }
    })
  }
}

// ---------------------------------------------------------------- 5. 项目 A 会议与纪要

async function stepMeetings() {
  const admin = need(ctx.users.admin, 'demo_admin')
  const leader = need(ctx.users.leader, 'demo_leader')
  const member = need(ctx.users.member, 'demo_member')
  const projectA = need(ctx.projectA, '项目 A')

  const attendeeIds = [leader.id, admin.id, member.id]
  const heldTomorrow = beijingDateTimeOffset(1, 10, 0, 0)
  const heldYesterday = beijingDateTimeOffset(-1, 14, 0, 0)

  const listData = await call(`/meetings?projectId=${projectA.id}&size=100`, {
    headers: auth(admin.token),
  })
  const existingByTitle = new Map((listData?.list ?? []).map((m) => [m.title, m]))

  // 即将开始的会议（明天上午 10 点，北京时间）
  let future = existingByTitle.get(MEETING_FUTURE_TITLE)
  const futurePayload = {
    projectId: projectA.id,
    title: MEETING_FUTURE_TITLE,
    heldAt: heldTomorrow,
    location: '线上会：腾讯会议（演示链接）',
    content: '议题：问答原型演示、课堂试点安排与里程碑进度确认',
    attendeeIds,
  }
  if (!future) {
    future = await call('/meetings', {
      method: 'POST',
      headers: auth(admin.token),
      body: JSON.stringify(futurePayload),
    })
    console.log(
      `✓ 创建会议「${MEETING_FUTURE_TITLE}」（id=${future.id}，heldAt=${future.heldAt}，status=${future.status}）`,
    )
  } else {
    console.log(
      `· 会议「${MEETING_FUTURE_TITLE}」已存在，复用（id=${future.id}，heldAt=${future.heldAt}，status=${future.status}）`,
    )
    if (future.heldAt !== heldTomorrow) {
      future = await call(`/meetings/${future.id}`, {
        method: 'PUT',
        headers: auth(admin.token),
        body: JSON.stringify({
          heldAt: heldTomorrow,
          location: futurePayload.location,
          content: futurePayload.content,
          attendeeIds,
        }),
      })
      console.log(`  ↳ 已刷新召开时间为明天 10:00（${heldTomorrow}）`)
    }
  }

  // 昨天的会议 + 提前结束/自然结束 + 人工纪要（含 2 条待办）
  let ended = existingByTitle.get(MEETING_ENDED_TITLE)
  if (!ended) {
    ended = await call('/meetings', {
      method: 'POST',
      headers: auth(admin.token),
      body: JSON.stringify({
        projectId: projectA.id,
        title: MEETING_ENDED_TITLE,
        heldAt: heldYesterday,
        location: '学院楼 302 会议室',
        content: '复盘需求评审过程，明确一期课堂问答原型的验收标准',
        attendeeIds,
      }),
    })
    console.log(
      `✓ 创建会议「${MEETING_ENDED_TITLE}」（id=${ended.id}，heldAt=${ended.heldAt}，status=${ended.status}）`,
    )
  } else {
    console.log(
      `· 会议「${MEETING_ENDED_TITLE}」已存在，复用（id=${ended.id}，status=${ended.status}）`,
    )
  }

  // 说明：heldAt 设为昨天时，后端按「开始时间 + 120 分钟」已推导为 ended，
  // 调用 /end 会返回 409「会议已结束」。这里仍按演示要求尝试调用一次，遇该提示则容忍。
  if (!ended.endedAt) {
    try {
      ended = await call(`/meetings/${ended.id}/end`, {
        method: 'POST',
        headers: auth(admin.token),
      })
      console.log(`✓ 已结束会议「${MEETING_ENDED_TITLE}」（endedAt=${ended.endedAt}）`)
    } catch (e) {
      if (e instanceof ApiError && String(e.message).includes('会议已结束')) {
        console.log(
          `· 会议「${MEETING_ENDED_TITLE}」已自然结束（超过 120 分钟），/end 返回 ${e.code} ${e.message}，继续写纪要`,
        )
        ended = await call(`/meetings/${ended.id}`, { headers: auth(admin.token) })
      } else {
        throw e
      }
    }
  } else {
    console.log(`· 会议「${MEETING_ENDED_TITLE}」已手动结束（endedAt=${ended.endedAt}）`)
  }

  const minutesRes = await call(`/meetings/${ended.id}/minutes`, {
    method: 'PUT',
    headers: auth(admin.token),
    body: JSON.stringify({ minutes: MEETING_MINUTES }),
  })
  console.log(
    `✓ 已写入会议纪要（id=${ended.id}，解析出待办 ${minutesRes?.todos?.length ?? '?'} 条，留待现场转看板任务）`,
  )

  ctx.meetings = { future, ended }
}

// ---------------------------------------------------------------- 6. 项目 A 成果

async function stepAchievements() {
  const leader = need(ctx.users.leader, 'demo_leader')
  const admin = need(ctx.users.admin, 'demo_admin')
  const member = need(ctx.users.member, 'demo_member')
  const projectA = need(ctx.projectA, '项目 A')

  const listData = await call(`/achievements?projectId=${projectA.id}&size=100`, {
    headers: auth(admin.token),
  })
  const existingByTitle = new Map((listData?.list ?? []).map((a) => [a.title, a]))

  // 1) 不走上报的论文成果（approvalStatus=none）
  let paper = existingByTitle.get(ACHIEVEMENT_PAPER_TITLE)
  if (!paper) {
    paper = await call('/achievements', {
      method: 'POST',
      headers: auth(admin.token),
      body: JSON.stringify({
        projectId: projectA.id,
        type: 'paper',
        title: ACHIEVEMENT_PAPER_TITLE,
        description: '面向智慧课堂场景的大模型问答系统设计与实现',
        members: [
          { userId: admin.id, contributionNote: '负责系统设计与实现' },
          { userId: member.id, contributionNote: '负责数据整理与实验评估' },
        ],
      }),
    })
    console.log(
      `✓ 创建成果「${paper.title}」（id=${paper.id}，type=${paper.type}，approvalStatus=${paper.approvalStatus}）`,
    )
  } else {
    console.log(
      `· 成果「${paper.title}」已存在，复用（id=${paper.id}，approvalStatus=${paper.approvalStatus}）`,
    )
  }

  // 2) demo_member 创建的成果，勾选 submitApproval，保持 pending 留待现场审批
  let pending = existingByTitle.get(ACHIEVEMENT_PENDING_TITLE)
  if (!pending) {
    pending = await call('/achievements', {
      method: 'POST',
      headers: auth(member.token),
      body: JSON.stringify({
        projectId: projectA.id,
        type: 'software',
        title: ACHIEVEMENT_PENDING_TITLE,
        description: '课堂问答系统可演示原型（待组长现场审批）',
        submitApproval: true,
        approverId: leader.id,
        members: [
          { userId: member.id, contributionNote: '负责原型开发与测试' },
          { userId: admin.id, contributionNote: '负责接口联调' },
        ],
      }),
    })
    console.log(
      `✓ 创建待审批成果「${pending.title}」（id=${pending.id}，approvalStatus=${pending.approvalStatus}）`,
    )
  } else {
    console.log(
      `· 成果「${pending.title}」已存在，复用（id=${pending.id}，approvalStatus=${pending.approvalStatus}）`,
    )
    if (pending.approvalStatus === 'approved') {
      console.log('! 提示：该成果当前已审批通过，脚本不会将其回退为 pending')
    }
  }

  ctx.achievements = { paper, pending }
}

// ---------------------------------------------------------------- 7. 文献

async function stepLiteratures() {
  const admin = need(ctx.users.admin, 'demo_admin')
  const member = need(ctx.users.member, 'demo_member')
  const teamId = need(ctx.teamId, '课题组')

  const listData = await call('/literatures?size=100', { headers: auth(admin.token) })
  const existingByTitle = new Map((listData?.list ?? []).map((l) => [l.title, l]))

  const specs = [
    {
      title: LITERATURE_1_TITLE,
      sourceUrl: 'https://arxiv.org/abs/2303.18223',
      tags: ['综述'],
    },
    {
      title: LITERATURE_2_TITLE,
      sourceUrl: 'https://arxiv.org/abs/2005.11401',
      tags: [],
    },
  ]

  for (const spec of specs) {
    await attempt(`文献「${spec.title}」`, async () => {
      let literature = existingByTitle.get(spec.title)
      if (!literature) {
        const body = {
          teamId,
          title: spec.title,
          sourceUrl: spec.sourceUrl,
        }
        if (spec.tags.length > 0) {
          body.tags = spec.tags
        }
        literature = await call('/literatures', {
          method: 'POST',
          headers: auth(admin.token),
          body: JSON.stringify(body),
        })
        console.log(
          `✓ 创建文献「${spec.title}」（id=${literature.id}，tags=${JSON.stringify(literature.tags)}）`,
        )
      } else {
        console.log(
          `· 文献「${spec.title}」已存在，复用（id=${literature.id}，readStatus=${literature.readStatus}）`,
        )
      }
      ctx.literatures.push(literature)
    })
  }

  const target = ctx.literatures[0]
  if (!target) {
    console.log('· 未找到可设置阅读状态的文献，跳过 read-status')
    return
  }
  if (target.readStatus === 'read') {
    console.log(`· 文献「${target.title}」已为 read，跳过`)
    return
  }
  const updated = await call(`/literatures/${target.id}/read-status`, {
    method: 'PUT',
    headers: auth(member.token),
    body: JSON.stringify({ readStatus: 'read' }),
  })
  console.log(
    `✓ ${member.username} 将文献「${updated.title}」置为 read（id=${updated.id}）`,
  )
}

// ---------------------------------------------------------------- 9. 好友

async function stepFriends() {
  const leader = need(ctx.users.leader, 'demo_leader')
  const member = need(ctx.users.member, 'demo_member')
  const newbie = need(ctx.users.newbie, 'demo_newbie')

  // member → leader 申请，并由 leader 接受，成为好友
  try {
    await call('/friends/requests', {
      method: 'POST',
      headers: auth(member.token),
      body: JSON.stringify({ uid: leader.uid }),
    })
    console.log(`✓ ${member.username} 向 ${leader.username} 发起好友申请`)
  } catch (e) {
    // 仅容忍「已申请 / 已是好友」这类 409 冲突，其它错误照常抛出
    if (!(e instanceof ApiError && e.code === 409)) throw e
    console.log(
      `· ${member.username} → ${leader.username} 申请未新建（已申请/已是好友）：${formatError(e)}`,
    )
  }

  const requests = await call('/friends/requests', { headers: auth(leader.token) })
  const hit = (requests?.incoming ?? []).find((r) => r.publicUid === member.uid)
  if (hit) {
    await call(`/friends/requests/${hit.requestId}/accept`, {
      method: 'POST',
      headers: auth(leader.token),
    })
    console.log(`✓ ${leader.username} 接受 ${member.username} 的好友申请`)
  } else {
    const friends = await call('/friends', { headers: auth(leader.token) })
    const isFriend = (friends?.list ?? []).some((f) => f.publicUid === member.uid)
    if (isFriend) {
      console.log(`· ${leader.username} 与 ${member.username} 已是好友，跳过接受`)
    } else {
      console.log(`· 未找到 ${member.username} 对 ${leader.username} 的待处理申请`)
    }
  }

  // newbie → leader 申请保持 pending，留给现场演示「收到的申请」
  try {
    await call('/friends/requests', {
      method: 'POST',
      headers: auth(newbie.token),
      body: JSON.stringify({ uid: leader.uid }),
    })
    console.log(
      `✓ ${newbie.username} 向 ${leader.username} 发起好友申请（保持 pending，留待现场）`,
    )
  } catch (e) {
    // 仅容忍「已申请 / 已是好友」这类 409 冲突，其它错误照常抛出
    if (!(e instanceof ApiError && e.code === 409)) throw e
    console.log(
      `· ${newbie.username} → ${leader.username} 申请未新建（已存在/已是好友）：${formatError(e)}`,
    )
  }
}

// ---------------------------------------------------------------- 10. 社区招募帖

async function stepCommunity() {
  const leader = need(ctx.users.leader, 'demo_leader')

  const rawTags = await call('/community/tags', { headers: auth(leader.token) })
  const tags = Array.isArray(rawTags) ? rawTags : (rawTags?.list ?? [])
  if (tags.length < 2) {
    throw new Error(`社区标签不足 2 个（当前 ${tags.length} 个）`)
  }
  const picked = tags.slice(0, 2)
  const tagIds = picked.map((t) => t.id)

  const listData = await call(
    `/community/posts?mine=true&q=${encodeURIComponent(COMMUNITY_POST_TITLE)}&size=100`,
    { headers: auth(leader.token) },
  )
  const existing = (listData?.list ?? []).find((p) => p.title === COMMUNITY_POST_TITLE)
  if (existing) {
    console.log(
      `· 社区招募帖已存在，复用（id=${existing.id}，status=${existing.status}）`,
    )
    ctx.communityPost = existing
    return
  }

  const post = await call('/community/posts', {
    method: 'POST',
    headers: auth(leader.token),
    body: JSON.stringify({
      title: COMMUNITY_POST_TITLE,
      content: COMMUNITY_POST_CONTENT,
      tagIds,
      recruitTotal: 3,
    }),
  })
  console.log(
    `✓ 发布社区招募帖「${post.title}」（id=${post.id}，tagIds=${tagIds.join(',')}，标签=${picked.map((t) => t.name).join('/')}，recruitTotal=3）`,
  )
  ctx.communityPost = post
}

// ---------------------------------------------------------------- 8. 讨论区与私信

async function stepProjectChat() {
  const leader = need(ctx.users.leader, 'demo_leader')
  const admin = need(ctx.users.admin, 'demo_admin')
  const member = need(ctx.users.member, 'demo_member')
  const projectA = need(ctx.projectA, '项目 A')

  const conv = await call('/conversations/group', {
    method: 'POST',
    headers: auth(admin.token),
    body: JSON.stringify({ projectId: projectA.id }),
  })
  ctx.conversations.project = conv.id
  console.log(`· 项目 A 讨论区会话 id=${conv.id}`)

  const messages = await call(`/conversations/${conv.id}/messages?limit=200`, {
    headers: auth(admin.token),
  })
  const specs = [
    { sender: admin, content: '大家好，智慧课堂问答系统的立项已通过，今天开始按看板推进。' },
    { sender: member, content: '收到，我先梳理课堂问答的典型场景和测试样例。' },
    { sender: leader, content: '好的，周五前我们过一遍原型和里程碑进度。' },
  ]
  for (const spec of specs) {
    await attempt(`项目讨论区消息（${spec.sender.username}）`, async () => {
      // ensure 接口只把「调用者本人」加为会话成员（与前端进入讨论区时的行为一致），
      // 因此每个发消息的人都要先各自 ensure 一次，否则发消息 404 会话不存在。
      await call('/conversations/group', {
        method: 'POST',
        headers: auth(spec.sender.token),
        body: JSON.stringify({ projectId: projectA.id }),
      })
      const exists = (messages ?? []).some(
        (m) => m.senderId === spec.sender.id && m.content === spec.content,
      )
      if (exists) {
        console.log(`· 项目讨论区消息已存在，跳过（${spec.sender.username}）`)
        return
      }
      await call(`/conversations/${conv.id}/messages`, {
        method: 'POST',
        headers: auth(spec.sender.token),
        body: JSON.stringify({ content: spec.content }),
      })
      console.log(`✓ ${spec.sender.username} 在项目讨论区发消息`)
    })
  }
}

async function stepMeetingChat() {
  const leader = need(ctx.users.leader, 'demo_leader')
  const admin = need(ctx.users.admin, 'demo_admin')
  const member = need(ctx.users.member, 'demo_member')
  const future = need(ctx.meetings.future, '未结束会议')

  const conv = await call('/conversations/meeting', {
    method: 'POST',
    headers: auth(admin.token),
    body: JSON.stringify({ meetingId: future.id }),
  })
  ctx.conversations.meeting = conv.id
  console.log(`· 会议讨论区会话 id=${conv.id}（会议「${future.title}」）`)

  const messages = await call(`/conversations/${conv.id}/messages?limit=200`, {
    headers: auth(admin.token),
  })
  const specs = [
    {
      sender: admin,
      content: '明天上午 10 点开会，议题是问答原型演示和课堂试点安排。',
    },
    { sender: member, content: '收到，我会提前准备测试样例和演示环境。' },
  ]
  for (const spec of specs) {
    await attempt(`会议讨论区消息（${spec.sender.username}）`, async () => {
      // 同项目讨论区：每个发消息的人先各自 ensure 入会话
      await call('/conversations/meeting', {
        method: 'POST',
        headers: auth(spec.sender.token),
        body: JSON.stringify({ meetingId: future.id }),
      })
      const exists = (messages ?? []).some(
        (m) => m.senderId === spec.sender.id && m.content === spec.content,
      )
      if (exists) {
        console.log(`· 会议讨论区消息已存在，跳过（${spec.sender.username}）`)
        return
      }
      await call(`/conversations/${conv.id}/messages`, {
        method: 'POST',
        headers: auth(spec.sender.token),
        body: JSON.stringify({ content: spec.content }),
      })
      console.log(`✓ ${spec.sender.username} 在会议讨论区发消息`)
    })
  }
}

async function stepPrivateChat() {
  const leader = need(ctx.users.leader, 'demo_leader')
  const member = need(ctx.users.member, 'demo_member')

  const conv = await call('/conversations/private', {
    method: 'POST',
    headers: auth(member.token),
    body: JSON.stringify({ peerUserId: leader.id }),
  })
  ctx.conversations.private = conv.id
  console.log(`· ${member.username} ↔ ${leader.username} 私信会话 id=${conv.id}`)

  const messages = await call(`/conversations/${conv.id}/messages?limit=200`, {
    headers: auth(member.token),
  })
  const specs = [
    { sender: member, content: '李老师，明天周会的演示环境我今晚会部署好。' },
    { sender: leader, content: '好的，辛苦啦，记得把演示脚本也发我一份。' },
    { sender: member, content: '没问题，另外我把任务看板里的联调任务标成进行中了。' },
    { sender: leader, content: '收到，明早我们提前十分钟对一下流程。' },
  ]
  for (const spec of specs) {
    await attempt(`私信消息（${spec.sender.username}）`, async () => {
      const exists = (messages ?? []).some(
        (m) => m.senderId === spec.sender.id && m.content === spec.content,
      )
      if (exists) {
        console.log(`· 私信消息已存在，跳过（${spec.sender.username}）`)
        return
      }
      await call(`/conversations/${conv.id}/messages`, {
        method: 'POST',
        headers: auth(spec.sender.token),
        body: JSON.stringify({ content: spec.content }),
      })
      console.log(`✓ ${spec.sender.username} 发送私信`)
    })
  }
}

async function stepFileMessage() {
  const member = need(ctx.users.member, 'demo_member')
  const convId = need(ctx.conversations.private, '成员与组长私信会话')

  const messages = await call(`/conversations/${convId}/messages?limit=200`, {
    headers: auth(member.token),
  })
  const fileContent = '演示附件：项目周会议程.txt'
  const exists = (messages ?? []).some(
    (m) => m.senderId === member.id && m.msgType === 'file' && m.content === fileContent,
  )
  if (exists) {
    console.log('· 私信文件消息已存在，跳过上传与发送')
    return
  }

  const fileText = [
    '项目周会议程（演示）',
    '1. 课堂问答原型演示',
    '2. 课堂试点安排',
    '3. 里程碑进度确认',
    '',
  ].join('\n')
  const uploaded = await uploadFile(member.token, '项目周会议程.txt', fileText)
  console.log(`✓ ${member.username} 上传文件「${uploaded.originalName}」（fileId=${uploaded.id}）`)

  await call(`/conversations/${convId}/messages`, {
    method: 'POST',
    headers: auth(member.token),
    body: JSON.stringify({ content: fileContent, fileId: uploaded.id }),
  })
  console.log('✓ 在私信会话中发送文件消息')
}

// ---------------------------------------------------------------- 收尾汇总

function printSummary() {
  console.log('\n================ 演示账号汇总 ================')
  console.log('（密码统一为 Demo12345!）')
  for (const spec of ACCOUNTS) {
    const u = ctx.users[spec.key]
    console.log(
      `  ${spec.username}  ${spec.nickname}  密码=${PASSWORD}  UID=${u?.uid ?? '（未创建）'}`,
    )
  }

  console.log('\n================ 预置数据清单 ================')
  console.log(`  课题组：「${TEAM_NAME}」${ctx.teamId ? `（id=${ctx.teamId}）` : '（未创建）'}`)
  console.log(
    `  项目 A：「${PROJECT_A_NAME}」` +
      (ctx.projectA
        ? `（id=${ctx.projectA.id}，approvalStatus=${ctx.projectA.approvalStatus}，status=${ctx.projectA.status}）`
        : '（未完成）'),
  )
  console.log(
    `  项目 B：「${PROJECT_B_NAME}」` +
      (ctx.projectB
        ? `（id=${ctx.projectB.id}，approvalStatus=${ctx.projectB.approvalStatus}）`
        : '（未完成）'),
  )
  console.log('  项目 A 任务：5 条（todo×2、doing×1 多人负责人、done×2 经状态流转产生 task_done 埋点）')
  console.log('  项目 A 任务评论：1 条任务下 2 条评论（管理员、成员各一条）')
  console.log('  项目 A 里程碑：2 条（done×1、pending×1）')
  console.log(
    `  会议：2 场（即将开始「${MEETING_FUTURE_TITLE}」、已结束「${MEETING_ENDED_TITLE}」+ 人工纪要含 2 条待办）`,
  )
  console.log(
    `  成果：2 条（论文「${ACHIEVEMENT_PAPER_TITLE}」未走审批；「${ACHIEVEMENT_PENDING_TITLE}」上报审批 pending）`,
  )
  console.log('  文献：2 条（含 1 条 tags=[综述] 外链；demo_member 已将其中一条置为 read）')
  console.log('  讨论区：项目 A 讨论区 3 条消息、会议讨论区 2 条消息')
  console.log('  私信：demo_member ↔ demo_leader 各 2 条（共 4 条）+ 1 条文件消息')
  console.log('  好友：demo_member 与 demo_leader 已成好友')
  console.log(
    `  社区招募帖：「${COMMUNITY_POST_TITLE}」` +
      (ctx.communityPost
        ? `（id=${ctx.communityPost.id}，recruitTotal=${ctx.communityPost.recruitTotal}）`
        : '（未完成）'),
  )

  console.log('\n================ 留待现场演示的 pending 项 ================')
  console.log('  1. 项目 B 立项审批 pending —— 组长审批中心待处理')
  console.log(
    `  2. 成果上报审批 pending「${ACHIEVEMENT_PENDING_TITLE}」—— 组长审批中心待处理`,
  )
  console.log('  3. demo_newbie → demo_leader 好友申请 pending —— 组长「好友申请·收到的」页签')
  console.log(
    `  4. 社区招募帖「${COMMUNITY_POST_TITLE}」待 demo_newbie 现场申请，组长现场通过后自动建组`,
  )
  console.log('  5. 已结束会议纪要含 2 条待办 —— 现场演示「待办转看板任务」（脚本未调用 todos-to-tasks）')

  if (ctx.failures.length > 0) {
    console.log(`\n本次执行有 ${ctx.failures.length} 个失败项（见上方 ✗ 行），请人工核查后重跑。`)
    process.exitCode = 1
  } else {
    console.log('\n全部步骤执行成功。')
  }
}

async function main() {
  console.log(`演示数据种子脚本目标：${BASE}`)
  console.log('提示：只创建/复用演示数据，不执行删除操作；pending 项保留给现场演示。\n')

  for (const spec of ACCOUNTS) {
    await runStep(`账号 ${spec.username}`, async () => {
      const user = await ensureUser(spec.username, spec.nickname, spec.bio)
      user.key = spec.key
      ctx.users[spec.key] = user
      console.log(
        `✓ 账号就绪 ${spec.username}（${spec.nickname}，UID=${user.uid}，内部 id=${user.id}）`,
      )
    })
  }

  await runStep('课题组与成员角色', stepTeam)
  await runStep('项目 A 立项审批与成员', stepProjectA)
  await runStep('项目 B 待审批立项', stepProjectB)
  await runStep('项目 A 任务与评论', stepTasks)
  await runStep('项目 A 里程碑', stepMilestones)
  await runStep('项目 A 会议与纪要', stepMeetings)
  await runStep('项目 A 成果', stepAchievements)
  await runStep('课题组文献', stepLiteratures)
  await runStep('好友关系与申请', stepFriends)
  await runStep('社区招募帖', stepCommunity)
  await runStep('项目讨论区消息', stepProjectChat)
  await runStep('会议讨论区消息', stepMeetingChat)
  await runStep('成员与组长私信', stepPrivateChat)
  await runStep('私信文件消息', stepFileMessage)

  printSummary()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
