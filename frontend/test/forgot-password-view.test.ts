/**
 * 忘记密码页组件测试（Issue #117）。
 *
 * 覆盖两步流程：
 *  - 第一步用户名为空不提交；
 *  - 第一步提交成功后调用发送验证码接口并进入第二步；
 *  - 第二步两次密码不一致时本地拦截，不发重置请求；
 *  - 第二步提交成功后重置密码、写入登录态并跳转概览；
 *  - 「返回上一步」回到第一步且保留已输入用户名。
 *
 * 后端接口全部 mock——组件测试只关心渲染与交互，接口契约由后端单测负责。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import ElementPlus, { ElMessage } from 'element-plus'
import ForgotPasswordView from '@/views/ForgotPasswordView.vue'

const mocks = vi.hoisted(() => ({
  authApi: {
    forgotPassword: vi.fn(),
    resetPassword: vi.fn()
  },
  routerReplace: vi.fn()
}))

const { authApi, routerReplace } = mocks

vi.mock('@/api', () => ({
  authApi: mocks.authApi
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    replace: mocks.routerReplace,
    push: vi.fn()
  })
}))

const USER = {
  id: '1',
  username: 'zhangsan',
  nickname: '张三',
  avatar: '',
  email: 'z@example.com',
  publicUid: 'U10001'
}

function mountView() {
  return mount(ForgotPasswordView, {
    global: {
      plugins: [createPinia(), ElementPlus]
    }
  })
}

/** 在第一步填入用户名并点击「发送验证码」，等待响应 */
async function goToStepTwo(wrapper: ReturnType<typeof mountView>, username = 'zhangsan') {
  await wrapper.find('input').setValue(username)
  const sendBtn = wrapper.findAll('button').find((b) => b.text().trim() === '发送验证码')
  expect(sendBtn).toBeTruthy()
  await sendBtn!.trigger('click')
  await flushPromises()
}

/** 按出现顺序取第二步的三个输入框：验证码 / 新密码 / 确认新密码 */
function stepTwoInputs(wrapper: ReturnType<typeof mountView>) {
  const inputs = wrapper.findAll('input')
  expect(inputs.length).toBe(3)
  return { code: inputs[0], password: inputs[1], confirm: inputs[2] }
}

describe('ForgotPasswordView 忘记密码（Issue #117）', () => {
  let successSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.clearAllMocks()
    successSpy = vi
      .spyOn(ElMessage, 'success')
      .mockImplementation(() => ({ close: vi.fn() }) as never)
  })

  it('第一步用户名为空时不提交', async () => {
    const wrapper = mountView()

    const sendBtn = wrapper.findAll('button').find((b) => b.text().trim() === '发送验证码')
    expect(sendBtn).toBeTruthy()
    await sendBtn!.trigger('click')
    await flushPromises()

    expect(authApi.forgotPassword).not.toHaveBeenCalled()
    // 仍停留在第一步
    expect(wrapper.text()).toContain('发送验证码')
  })

  it('第一步提交后按用户名发送验证码并进入第二步', async () => {
    authApi.forgotPassword.mockResolvedValue(null)

    const wrapper = mountView()
    await goToStepTwo(wrapper)

    expect(authApi.forgotPassword).toHaveBeenCalledWith({ username: 'zhangsan' })
    expect(successSpy).toHaveBeenCalledWith('验证码已发送')
    expect(wrapper.text()).toContain('重置密码')
    expect(wrapper.findAll('input').length).toBe(3)
  })

  it('第二步两次密码不一致时本地拦截，不发重置请求', async () => {
    authApi.forgotPassword.mockResolvedValue(null)
    authApi.resetPassword.mockResolvedValue({ token: 'token-1', user: USER })

    const wrapper = mountView()
    await goToStepTwo(wrapper)

    const { code, password, confirm } = stepTwoInputs(wrapper)
    await code.setValue('123456')
    await password.setValue('abc12345')
    await confirm.setValue('abc123456')

    const resetBtn = wrapper.findAll('button').find((b) => b.text().trim() === '重置密码')
    expect(resetBtn).toBeTruthy()
    await resetBtn!.trigger('click')
    await flushPromises()

    expect(authApi.resetPassword).not.toHaveBeenCalled()
    // el-form 的错误文案有 100ms 防抖（refDebounced），等它渲染出来
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(wrapper.text()).toContain('两次输入的密码不一致')
  })

  it('第二步提交成功后重置密码、写入登录态并跳转概览', async () => {
    authApi.forgotPassword.mockResolvedValue(null)
    authApi.resetPassword.mockResolvedValue({ token: 'token-new', user: USER })

    const wrapper = mountView()
    await goToStepTwo(wrapper)

    const { code, password, confirm } = stepTwoInputs(wrapper)
    await code.setValue('123456')
    await password.setValue('abc12345')
    await confirm.setValue('abc12345')

    const resetBtn = wrapper.findAll('button').find((b) => b.text().trim() === '重置密码')
    await resetBtn!.trigger('click')
    await flushPromises()

    expect(authApi.resetPassword).toHaveBeenCalledWith({
      username: 'zhangsan',
      code: '123456',
      newPassword: 'abc12345'
    })
    // 本地登录态由 Pinia store 写入 localStorage，刷新后仍有效
    expect(localStorage.getItem('se2026_token')).toBe('token-new')
    expect(successSpy).toHaveBeenCalledWith('密码重置成功')
    expect(routerReplace).toHaveBeenCalledWith('/overview')
  })

  it('「返回上一步」回到第一步且保留已输入用户名', async () => {
    authApi.forgotPassword.mockResolvedValue(null)

    const wrapper = mountView()
    await goToStepTwo(wrapper, 'lisi')

    const backLink = wrapper.findAll('.el-link').find((l) => l.text().trim() === '返回上一步')
    expect(backLink).toBeTruthy()
    await backLink!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('发送验证码')
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('lisi')
  })
})
