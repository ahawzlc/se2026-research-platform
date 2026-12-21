import js from '@eslint/js'
import pluginVue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'
import eslintConfigPrettier from 'eslint-config-prettier'

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', '*.min.js']
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/essential'],
  eslintConfigPrettier,
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser
      },
      // .ts 里 no-undef 已由 typescript-eslint 关闭（TS 编译器自会检查），
      // 但 .vue 的 script 块不在其覆盖范围，需显式声明浏览器全局对象
      globals: {
        navigator: 'readonly',
        window: 'readonly',
        document: 'readonly',
        localStorage: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        HTMLElement: 'readonly',
        // 头像上传前在浏览器端裁剪缩放（ProfileView 的 shrinkAvatar）
        File: 'readonly',
        Blob: 'readonly',
        createImageBitmap: 'readonly',
        URL: 'readonly',
        // 对外首页顶栏导航随滚动高亮（LandingView）
        IntersectionObserver: 'readonly',
        // 对外首页的滚动视差、指针视差与翻页（LandingView）
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        PointerEvent: 'readonly',
        WheelEvent: 'readonly',
        KeyboardEvent: 'readonly',
        // 对外首页按屏更新地址栏锚点（LandingView）
        location: 'readonly',
        history: 'readonly',
        // 全站侧栏的高亮块随导航尺寸重新定位（ShellSidebar）
        ResizeObserver: 'readonly',
        Node: 'readonly',
        // 头像 / 名字点进个人主页（UserLink）；页面交接时克隆旧页、等新页取数（AppShell）
        MouseEvent: 'readonly',
        Element: 'readonly',
        Event: 'readonly',
        URLSearchParams: 'readonly',
        performance: 'readonly'
      }
    }
  },
  {
    rules: {
      // 视图组件使用单词名（DashboardView 等已满足，保留此项便于新增页面）
      'vue/multi-word-component-names': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
      ]
    }
  }
)
