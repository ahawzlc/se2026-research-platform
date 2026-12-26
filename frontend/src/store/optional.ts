import { getCurrentInstance } from 'vue'

/** 应用有没有装 pinia（视图单测里常常没装）：走全局属性查，不走 inject，免得刷警告 */
export function hasPinia(): boolean {
  return Boolean(getCurrentInstance()?.appContext.config.globalProperties.$pinia)
}
