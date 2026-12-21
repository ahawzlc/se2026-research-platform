/**
 * 任务分页与截止日判断的真实源码回归（原 F-3 用例的存量部分）。
 * 固定时钟 + 真实 api/tasks 与看板 SFC；只在网络边界打桩。
 * 旧「项目概览」页的待办卡片用例随页面退役（Issue #140），对应当前行为的部分迁到 test/home-view.test.ts。
 */
/* global require */
/* eslint-disable @typescript-eslint/no-require-imports -- Node 原生测试 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { fixedDate, loadUtils, makeApi, mountBoard, task } = require('./helpers/f3-harness.cjs')

const NOW = new Date(2026, 10, 27, 1, 0)
const ids = (rows) => Array.from(rows, (row) => row.id)

function paginate(rows, page, size) {
  return { list: rows.slice((page - 1) * size, page * size), total: rows.length }
}

test('分页读到空页即可结束，且不会掩盖下一页请求失败', async () => {
  const empty = makeApi({ fetchTasks: async () => ({ list: [], total: 500 }) })
  assert.equal((await empty.tasksApi.fetchAllTasks({ projectId: 'p1' })).length, 0)
  assert.equal(empty.fetchTasks.mock.callCount(), 1)
  const broken = makeApi({
    fetchTasks: async ({ page }) => {
      if (page === 2) throw new Error('second-page-error')
      return { list: Array.from({ length: 100 }, (_, i) => task(String(i))), total: 107 }
    }
  })
  await assert.rejects(broken.tasksApi.fetchAllTasks({ projectId: 'p1' }), /second-page-error/)
})

test('逐页取到 total 为止：107 条翻两页，第二页参与结果', async () => {
  const rows = Array.from({ length: 107 }, (_, i) => task(String(i), { projectId: `p${i}` }))
  const api = makeApi({ fetchTasks: async ({ page, size }) => paginate(rows, page, size) })
  const result = await api.tasksApi.fetchAllTasks({ mine: true })
  assert.equal(result.length, 107)
  assert.equal(api.fetchTasks.mock.callCount(), 2)
  for (const [i, call] of api.fetchTasks.mock.calls.entries()) {
    assert.deepEqual({ ...call.arguments[0] }, { mine: true, page: i + 1, size: 100 })
  }
})

// 用例日期是固定时钟的输入，不与运行用例当天的真实日期比较。
for (const boundary of [
  { name: '周五凌晨', now: new Date(2026, 10, 27, 0, 30), today: '2026-11-27' },
  { name: '周日', now: new Date(2026, 10, 29, 23, 30), today: '2026-11-29' },
  { name: '周一', now: new Date(2026, 10, 30, 0, 30), today: '2026-11-30' },
  { name: '跨年周', now: new Date(2026, 11, 31, 1), today: '2026-12-31' }
]) {
  test(`固定时钟：${boundary.name}，today() 取本地日期`, () => {
    const utils = loadUtils(fixedDate(boundary.now))
    assert.equal(utils.today(), boundary.today)
  })
}

test('凌晨 1 点：逾期判断按本地日期；今天和已完成不逾期', () => {
  const utils = loadUtils(fixedDate(NOW))
  const yesterday = task('yesterday', { dueDate: '2026-11-26' })
  const today = task('today', { dueDate: '2026-11-27' })
  const done = task('done', { dueDate: '2026-11-26', status: 'done' })
  assert.equal(utils.today(), '2026-11-27')
  assert.equal(utils.isTaskOverdue(yesterday), true)
  assert.equal(utils.isTaskOverdue(today), false)
  assert.equal(utils.isTaskOverdue(done), false)
  assert.equal(utils.isMilestoneOverdue({ dueDate: yesterday.dueDate, status: 'todo' }), true)
  assert.equal(utils.isMilestoneOverdue({ dueDate: yesterday.dueDate, status: 'done' }), false)
})

test('看板复用分页读取，第 107 条落入正确列；mine 参数现状保持不变', async (t) => {
  const rows = Array.from({ length: 107 }, (_, i) =>
    task(String(i), { status: i === 106 ? 'doing' : 'todo' })
  )
  const api = makeApi({
    fetchTasks: async ({ projectId, mine, page, size }) => {
      assert.equal(projectId, 'p1')
      assert.equal(mine, undefined)
      return paginate(rows, page, size)
    }
  })
  const board = mountBoard(api, NOW)
  t.after(board.stop)
  board.state.currentProjectId.value = 'p1'
  await board.state.loadTasks()
  assert.equal(api.fetchTasks.mock.callCount(), 2)
  assert.equal(board.state.tasks.value.length, 107)
  assert.deepEqual(ids(board.state.columns.value.doing), ['106'])
  assert.equal(board.state.loading.value, false)
  assert.equal(board.state.isTaskOverdue(task('old', { dueDate: '2026-11-26' })), true)
  assert.equal(board.state.isTaskOverdue(task('today', { dueDate: '2026-11-27' })), false)
})
