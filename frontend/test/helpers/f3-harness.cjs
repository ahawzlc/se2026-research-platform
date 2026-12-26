/**
 * 只替换网络与路由边界，执行真实 api/tasks 分页 / utils / SFC setup。
 * 旧「项目概览」页随 Issue #140 退役后，这里只剩看板（TasksView）一条挂载路径。
 */
/* global require, __dirname, module */
/* eslint-disable @typescript-eslint/no-require-imports -- Node 原生测试编译 Vue */
const { mock } = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const vue = require('vue')
const { parse, compileScript } = require('vue/compiler-sfc')
const ts = require('typescript')

const frontend = path.resolve(__dirname, '../..')

function compile(source) {
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
}

function read(relative) {
  return fs.readFileSync(path.join(frontend, relative), 'utf8')
}

const deadlineCode = compile(read('src/utils/deadline.ts'))
const tasksCode = compile(read('src/api/tasks.ts'))

/** 无参数 new Date/Date.now 固定，有参数的日期运算保持原行为。 */
function fixedDate(now) {
  return class extends Date {
    constructor(...args) {
      if (args.length) super(...args)
      else super(now.getTime())
    }
    static now() {
      return now.getTime()
    }
  }
}

/** utils/deadline：纯函数，没有运行时依赖；在固定时钟下读「今天」。 */
function loadUtils(Clock = Date) {
  const exports = {}
  vm.runInNewContext(deadlineCode, {
    exports,
    Date: Clock,
    require(name) {
      throw new Error(`未声明的工具依赖：${name}`)
    }
  })
  return exports
}

/**
 * 真实的 api/tasks 模块：只把网络边界换成替身，
 * fetchTasks / fetchAllTasks 的分页逻辑都是源码本身。
 */
function loadTasksApi(fetchTasks) {
  const http = {
    get: mock.fn((_url, { params }) => fetchTasks(params)),
    post: mock.fn(),
    put: mock.fn(),
    delete: mock.fn()
  }
  const exports = {}
  vm.runInNewContext(tasksCode, {
    exports,
    require(name) {
      if (name === './request') return { http, request: http }
      throw new Error(`未声明的接口依赖：${name}`)
    }
  })
  return { tasksApi: exports, http }
}

function makeApi(options = {}) {
  // 底层 GET 的替身：入参是任务列表的查询参数，调用次数即任务接口的请求次数
  const fetchTasks = mock.fn(options.fetchTasks ?? (async () => ({ list: [], total: 0 })))
  const { tasksApi, http } = loadTasksApi(fetchTasks)
  return {
    tasksApi,
    http,
    fetchTasks,
    authApi: { fetchMe: mock.fn(async () => ({ id: 'u1', nickname: '用户' })) },
    meetingsApi: { fetchMeetings: mock.fn(async () => ({ list: [], total: 0 })) },
    projectsApi: {
      fetchProjects: mock.fn(async () => ({ list: options.projects ?? [], total: 0 })),
      fetchMilestones: mock.fn(async () => options.milestones ?? [])
    }
  }
}

function task(id, overrides = {}) {
  return {
    id,
    projectId: 'p1',
    projectName: '项目一',
    title: `任务 ${id}`,
    assignees: [{ userId: 'u1', nickname: '甲' }],
    status: 'todo',
    priority: 'medium',
    dueDate: '',
    sortOrder: 100,
    ...overrides
  }
}

function mountBoard(api, now) {
  const file = path.join(frontend, 'src/views/TasksView.vue')
  const { descriptor } = parse(fs.readFileSync(file, 'utf8'), { filename: file })
  const code = compile(compileScript(descriptor, { id: 'f3-board' }).content)
  const Clock = fixedDate(now)
  const utils = loadUtils(Clock)
  const exports = {}
  const scope = vue.effectScope()
  vm.runInNewContext(
    code,
    {
      exports,
      Date: Clock,
      require(name) {
        // 用例手动调用 loadTasks，避免生命周期/项目切换引起无关的成员请求。
        if (name === 'vue') return { ...vue, watch() {}, onMounted() {} }
        if (name === 'vue-router') return { useRoute: () => ({ query: {} }) }
        if (name === 'element-plus') return { ElMessage: {}, ElMessageBox: {} }
        if (name === 'vuedraggable') return { __esModule: true, default: {} }
        if (name === '@/api') return api
        if (name === '@/utils/deadline') return utils
        if (name === '@/composables/useUnsavedForm')
          return require('./unsaved-form.cjs')(vue, { ElMessageBox: {} })
        throw new Error(`未声明的看板依赖：${name}`)
      }
    },
    { filename: file }
  )
  const state = scope.run(() => exports.default.setup({}, { expose() {} }))
  return { state, stop: () => scope.stop() }
}

module.exports = { fixedDate, loadUtils, makeApi, mountBoard, task }
