import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ElMessageBox } from 'element-plus'
import { useUnsavedForm } from '@/composables/useUnsavedForm'

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
})

async function setup() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { render: () => null } }]
  })
  await router.push('/tasks?projectId=1&taskId=7')
  const visible = ref(false)
  const busy = ref(false)
  const form = reactive({ title: '', ids: [] as string[] })
  let guard!: ReturnType<typeof useUnsavedForm>
  const wrapper = mount(
    defineComponent({
      setup() {
        guard = useUnsavedForm(
          visible,
          () => form,
          () => busy.value
        )
        return () => h('div')
      }
    }),
    { global: { plugins: [router] } }
  )
  visible.value = true
  return { router, visible, busy, form, guard, wrapper }
}

describe('未保存表单保护', () => {
  it('未修改或修改后还原：直接关闭，不打扰用户', async () => {
    const { visible, form, guard } = await setup()
    form.title = '临时标题'
    form.title = ''
    const done = vi.fn()
    await guard.beforeClose(done)
    expect(done).toHaveBeenCalledOnce()
    await guard.close()
    expect(visible.value).toBe(false)
    expect(ElMessageBox.confirm).not.toHaveBeenCalled()
  })

  it('有修改时选择继续编辑：标题与多人选择均保留', async () => {
    const { visible, form, guard } = await setup()
    form.title = '未保存标题'
    form.ids.push('2')
    const done = vi.fn()
    await guard.beforeClose(done)
    expect(done).not.toHaveBeenCalled()
    expect(visible.value).toBe(true)
    expect(form).toEqual({ title: '未保存标题', ids: ['2'] })
  })

  it('确认放弃后关闭；再次打开以新的表单内容为基准', async () => {
    const { visible, form, guard } = await setup()
    form.title = '第一次'
    vi.mocked(ElMessageBox.confirm).mockResolvedValue('confirm')
    await guard.close()
    expect(visible.value).toBe(false)
    form.title = '第二次的默认内容'
    visible.value = true
    expect(guard.dirty.value).toBe(false)
    await guard.close()
    expect(ElMessageBox.confirm).toHaveBeenCalledOnce()
  })

  it('并发关闭请求只显示一次确认', async () => {
    const { form, guard } = await setup()
    form.title = '更改'
    let resolve!: (value: 'confirm') => void
    vi.mocked(ElMessageBox.confirm).mockReturnValue(
      new Promise((r) => {
        resolve = r
      })
    )
    const first = guard.close()
    const second = guard.close()
    expect(ElMessageBox.confirm).toHaveBeenCalledOnce()
    resolve('confirm')
    await Promise.all([first, second])
  })

  it('保存或上传进行中不可关闭，也不弹放弃确认', async () => {
    const { busy, visible, form, guard } = await setup()
    form.title = '正在保存'
    busy.value = true
    await guard.close()
    expect(visible.value).toBe(true)
    expect(ElMessageBox.confirm).not.toHaveBeenCalled()
  })

  it('保存成功程序关闭不确认；失败保留表单仍然受保护', async () => {
    const { visible, form, guard } = await setup()
    form.title = '输入'
    expect(guard.dirty.value).toBe(true)
    visible.value = false
    await guard.close()
    expect(ElMessageBox.confirm).not.toHaveBeenCalled()
    visible.value = true
    form.title = '失败后保留的输入'
    await guard.close()
    expect(visible.value).toBe(true)
    expect(ElMessageBox.confirm).toHaveBeenCalledOnce()
  })

  it('离开页面、切换项目：继续编辑时取消导航，放弃时才离开', async () => {
    const { router, visible, form } = await setup()
    form.title = '输入'
    await router.push('/home')
    expect(router.currentRoute.value.path).toBe('/tasks')
    await router.push('/tasks?projectId=2')
    expect(router.currentRoute.value.query.projectId).toBe('1')
    expect(visible.value).toBe(true)
    vi.mocked(ElMessageBox.confirm).mockResolvedValue('confirm')
    await router.push('/home')
    expect(router.currentRoute.value.path).toBe('/home')
    expect(visible.value).toBe(false)
  })

  it('同一记录深链清理不会意外关闭表单或产生确认', async () => {
    const { router, visible, form } = await setup()
    form.title = '输入'
    await router.replace('/tasks?projectId=1')
    expect(router.currentRoute.value.query.taskId).toBeUndefined()
    expect(visible.value).toBe(true)
    expect(ElMessageBox.confirm).not.toHaveBeenCalled()
  })

  it('初次打开编辑时同步项目范围，不应关掉未修改的编辑窗口', async () => {
    const { router, visible } = await setup()
    await router.replace('/tasks?projectId=2')
    expect(router.currentRoute.value.query.projectId).toBe('2')
    expect(visible.value).toBe(true)
    expect(ElMessageBox.confirm).not.toHaveBeenCalled()
  })

  it('刷新/关闭页签使用浏览器原生离开提醒，卸载后移除监听与路由守卫', async () => {
    const { router, wrapper, form } = await setup()
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)
    form.ids.push('2')
    const dirty = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirty)
    expect(dirty.defaultPrevented).toBe(true)
    wrapper.unmount()
    await flushPromises()
    const unmounted = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unmounted)
    expect(unmounted.defaultPrevented).toBe(false)
    await router.push('/home')
    expect(router.currentRoute.value.path).toBe('/home')
    expect(ElMessageBox.confirm).not.toHaveBeenCalled()
  })
})
