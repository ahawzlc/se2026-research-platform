/* global require, module, __dirname */
/* eslint-disable @typescript-eslint/no-require-imports -- legacy SFC 回归执行同一份 composable 源码 */
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

module.exports = function loadUnsavedForm(vue, elementPlus) {
  const exports = {}
  const source = fs.readFileSync(
    path.resolve(__dirname, '../../src/composables/useUnsavedForm.ts'),
    'utf8'
  )
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
  vm.runInNewContext(code, {
    exports,
    require(name) {
      if (name === 'vue') return vue
      if (name === 'element-plus') return elementPlus
      throw new Error(`未声明的表单保护依赖：${name}`)
    }
  })
  return exports
}
