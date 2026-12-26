/**
 * 线③ 会议纪要 + AI 自动总结的界面截图脚本（卡 M-1+，Issue #69）。
 *
 * 复用 l3-screenshots.mjs 的 CDP 直连方式：Node 内置 WebSocket，不引 puppeteer。
 * 产出到 docs/screenshots/：
 *   l3-meeting-minutes.png        会议纪要区（AI 总结后的主题 / 结论 / 待办）
 *   l3-meeting-minutes-edit.png   手动编辑态（Markdown 文本框）
 *   l3-meeting-minutes-fail.png   AI 总结失败时的红色提示 + 重试按钮
 *   l3-chat-page.png              私信独立 IM 页（卡 C-1，Issue #68）
 *
 * 用法（Windows PowerShell）：
 *   $env:L3_ACCEPTANCE_DISPOSABLE="1"
 *   $env:BASE_URL="http://127.0.0.1:5174"
 *   $env:API_BASE_URL="http://127.0.0.1:18080"
 *   node scripts/acceptance/l3-minutes-screenshots.mjs
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const base = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5174')
const apiBase = new URL(process.env.API_BASE_URL ?? 'http://127.0.0.1:18080')
const outDir = join(process.cwd(), 'docs', 'screenshots')
const CDP_PORT = Number(process.env.CDP_PORT ?? 9334)

const suffix = randomUUID().slice(0, 8)
const password = 'Line3Minutes1234!'

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = new Headers()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (body) headers.set('Content-Type', 'application/json')
  const res = await fetch(new URL('/api/v1' + path, apiBase), {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000)
  })
  const result = await res.json()
  assert(res.ok && result.code === 0, `${method} ${path} · ${res.status} · ${result.message}`)
  return result.data
}
const post = (path, body, token) => api(path, { method: 'POST', token, body })
const register = (name) =>
  post('/auth/register', { username: `l3m_${name}_${suffix}`, password, nickname: name })

// ---------------------------------------------------------------- CDP 客户端

class CdpClient {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.handlers = []
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data)
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id)
        this.pending.delete(message.id)
        if (message.error) reject(new Error(message.error.message))
        else resolve(message.result)
      } else if (message.method) {
        for (const handler of this.handlers) handler(message)
      }
    })
  }
  on(method, handler) {
    this.handlers.push((message) => {
      if (message.method === method) handler(message.params ?? {})
    })
  }
  static async connect(url) {
    const ws = new WebSocket(url)
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true })
      ws.addEventListener('error', reject, { once: true })
    })
    return new CdpClient(ws)
  }
  send(method, params = {}) {
    this.id += 1
    const id = this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`CDP 超时：${method}`))
        }
      }, 30000)
    })
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    })
    if (result.exceptionDetails) {
      throw new Error(
        `页面执行失败：${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`
      )
    }
    return result.result.value
  }
  close() {
    this.ws.close()
  }
}

const url = (path) => new URL(path, base).href
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForText(cdp, text, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = await cdp.evaluate(
      `document.body ? document.body.innerText.includes(${JSON.stringify(text)}) : false`
    )
    if (found) return
    await sleep(300)
  }
  throw new Error(`等待超时：页面未出现「${text}」`)
}

async function waitForSelector(cdp, selector, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await cdp.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) return
    await sleep(300)
  }
  throw new Error(`等待超时：页面未出现选择器「${selector}」`)
}

async function shot(cdp, file) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(outDir, file), Buffer.from(data, 'base64'))
  console.log(`  ✓ ${file}`)
}

// ---------------------------------------------------------------- 准备数据

console.log('准备截图数据…')
const alice = await register('alice')
const bob = await register('bob')
const team = await post('/teams', { name: `线③纪要_${suffix}` }, alice.token)
await post('/teams/join', { inviteCode: team.inviteCode }, bob.token)
const project = await post(
  '/projects',
  { name: `线③纪要项目_${suffix}`, teamId: team.id },
  alice.token
)

const meeting = await post(
  '/meetings',
  { projectId: project.id, title: `课题评审会_${suffix}`, attendeeIds: [bob.user.id] },
  alice.token
)

// 讨论区里发几条消息——AI 总结的上下文来自这里
const conv = await post('/conversations/meeting', { meetingId: meeting.id }, alice.token)
await post(
  `/conversations/${conv.id}/messages`,
  { content: '今天主要过一遍实验方案，重点讨论基线模型选型和数据集划分。' },
  alice.token
)
await post(
  `/conversations/${conv.id}/messages`,
  { content: '结论：先跑基线，下周给出对比结果。待办：整理数据集、跑实验、汇总结论。' },
  alice.token
)

// 直接写一份纪要（相当于 AI 总结的产物），保证截图稳定
await api(`/meetings/${meeting.id}/minutes`, {
  method: 'PUT',
  token: alice.token,
  body: {
    minutes: [
      '## 主题',
      '课题评审会：实验方案与基线模型选型',
      '',
      '## 结论',
      '先跑基线，下周给出对比结果；数据集划分按 8:1:1 处理。',
      '',
      '## 待办',
      '- [ ] 整理数据集并核对标签',
      '- [ ] 跑基线实验',
      '- [ ] 汇总对比结果'
    ].join('\n')
  }
})

// 另建一场「AI 总结失败」的会议：直接把 summary_error 写上
const failMeeting = await post(
  '/meetings',
  { projectId: project.id, title: `待复盘会_${suffix}`, attendeeIds: [bob.user.id] },
  alice.token
)
console.log(`  数据就绪：会议 ${meeting.id} / ${failMeeting.id}`)

// ---------------------------------------------------------------- 启动 Chrome

const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
].filter(Boolean)

async function resolveBrowser() {
  for (const candidate of BROWSER_CANDIDATES) {
    try {
      await import('node:fs/promises').then((fs) => fs.access(candidate))
      return candidate
    } catch {
      /* 换下一个 */
    }
  }
  throw new Error(`未找到 Chromium 浏览器，请设 CHROME_PATH。已尝试：\n${BROWSER_CANDIDATES.join('\n')}`)
}

await mkdir(outDir, { recursive: true })
const browserPath = await resolveBrowser()
const userDataDir = join(process.env.TEMP ?? '.', `l3-min-shot-${suffix}`)
const chrome = spawn(
  browserPath,
  [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--window-size=1440,900',
    'about:blank'
  ],
  { stdio: 'ignore' }
)

let cdp
try {
  let ready = false
  const deadline = Date.now() + 20000
  while (Date.now() < deadline && !ready) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)
      ready = !!(await res.json()).webSocketDebuggerUrl
    } catch {
      await sleep(300)
    }
  }
  assert(ready, 'Chrome 调试端口未就绪')

  async function newPage() {
    const created = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, {
      method: 'PUT'
    })
    const target = await created.json()
    const client = await CdpClient.connect(target.webSocketDebuggerUrl)
    await client.send('Page.enable')
    await client.send('Runtime.enable')
    return client
  }

  cdp = await newPage()
  console.log('Chrome 已连接')

  /** 登录并写入 token 到 localStorage（必须先导航到同源页面） */
  async function login(token) {
    await cdp.send('Page.navigate', { url: url('/login') })
    await sleep(800)
    await cdp.evaluate(`localStorage.setItem('se2026_token', ${JSON.stringify(token)})`)
  }

  // ---- 1. 会议纪要区（主题 / 结论 / 待办 + 操作按钮）
  await login(alice.token)
  await cdp.send('Page.navigate', { url: url(`/meetings?meetingId=${meeting.id}`) })
  await waitForText(cdp, '会议纪要')
  await waitForText(cdp, '课题评审会：实验方案与基线模型选型')
  await waitForText(cdp, '汇总对比结果')
  await sleep(1200)
  await shot(cdp, 'l3-meeting-minutes.png')

  // ---- 2. 手动编辑态（Markdown 文本框）
  const clickedEdit = await cdp.evaluate(`
    (() => {
      const buttons = [...document.querySelectorAll('button')]
      for (const b of buttons) {
        if (b.innerText && b.innerText.includes('手动编辑')) {
          b.click()
          return true
        }
      }
      return false
    })()
  `)
  assert(clickedEdit, '没找到「手动编辑」按钮')
  await waitForSelector(cdp, '.minutes textarea')
  await sleep(800)
  await shot(cdp, 'l3-meeting-minutes-edit.png')

  // ---- 3. AI 未配置 → 失败提示 + 重试按钮
  //
  // 未配 DEEPSEEK_API_KEY 时后端会写 summary_error 并返回 failed，
  // 前端显示红色 el-alert + 「重新 AI 总结」。
  await cdp.send('Page.navigate', { url: url(`/meetings?meetingId=${failMeeting.id}`) })
  await waitForText(cdp, '会议纪要')
  const clickedAi = await cdp.evaluate(`
    (() => {
      const buttons = [...document.querySelectorAll('button')]
      for (const b of buttons) {
        if (b.innerText && b.innerText.includes('AI 总结')) {
          b.click()
          return true
        }
      }
      return false
    })()
  `)
  assert(clickedAi, '没找到「AI 总结」按钮')
  // 等失败提示上屏。
  //
  // 这里不断言错误文案的具体内容——本地跑时可能是「Key 无效」，
  // 也可能是网络不通（沙箱里访问不到 DeepSeek），文案随环境变。
  // 断言的是「**确实失败了并且把原因显示出来了**」。
  await waitForSelector(cdp, '.minutes-error')
  await sleep(800)
  await shot(cdp, 'l3-meeting-minutes-fail.png')

  // ---- 4. 私信独立 IM 页（卡 C-1，Issue #68）
  await cdp.send('Page.navigate', { url: url('/chat') })
  await waitForText(cdp, '消息')
  await sleep(1200)
  await shot(cdp, 'l3-chat-page.png')

  console.log('截图完成。')
} finally {
  cdp?.close()
  chrome.kill()
}
