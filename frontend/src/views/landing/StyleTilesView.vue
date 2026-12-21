<script setup lang="ts">
import { computed, ref } from 'vue'
import { TILE_FAMILIES, TILES, type TileFamily } from './style-tiles'
import '@/assets/landing/fonts.css'

const family = ref<TileFamily | '全部'>('全部')
const FILTERS: (TileFamily | '全部')[] = ['全部', ...TILE_FAMILIES]
const shown = computed(() =>
  family.value === '全部' ? TILES : TILES.filter((t) => t.family === family.value)
)

// 所有样本共用同一块内容，只换设计语言，方便横向比较
const ROWS = [
  { state: 'doing', label: '进行中', name: '量化精度对比实验', who: '许', due: '11-29' },
  { state: 'done', label: '已完成', name: '端侧延迟测量脚本', who: '林', due: '11-26' },
  { state: 'late', label: '已逾期', name: '剪枝策略对比实验', who: '周', due: '11-22' },
  { state: 'todo', label: '待开始', name: '论文初稿', who: '沈', due: '12-12' }
]
const NAV = ['项目', '任务', '文献', '成果']
const BARS = [0.9, 0.6, 0.75, 0.4, 0.3, 0.5]
const paletteOf = (t: { vars: Record<string, string> }) =>
  ['--bg', '--surface', '--ink', '--accent', '--accent2', '--c3'].map((k) => t.vars[k] ?? '')
/** 「日常界面适配度」的小刻条，用该方向自己的强调色画 */
const fitBar = (t: { operate: number }) => ({
  background: `linear-gradient(to right, var(--accent) ${t.operate * 20}%, var(--line) 0)`
})
</script>

<template>
  <div class="lab">
    <header class="lab-head">
      <h1>设计语言样本墙</h1>
      <p>
        同一块界面内容，换成 20 种设计语言。这一轮只看气质与可行性，细节留到选定方向之后。
        仅开发态可见，不进入构建产物。
      </p>
      <div class="lab-filter" role="group" aria-label="按家族筛选">
        <button
          v-for="f in FILTERS"
          :key="f"
          type="button"
          :class="{ 'is-on': family === f }"
          :aria-pressed="family === f"
          @click="family = f"
        >
          {{ f }}
        </button>
      </div>
    </header>

    <div class="lab-grid">
      <article
        v-for="t in shown"
        :key="t.id"
        class="tile"
        :class="t.mods.map((m) => `m-${m}`)"
        :style="t.vars"
      >
        <header class="tile-head">
          <span class="tile-family">{{ t.family }}</span>
          <h2>{{ t.name }}</h2>
          <p>{{ t.line }}</p>
        </header>

        <div class="tile-app" aria-hidden="true">
          <aside class="a-side">
            <span class="a-brand">研</span>
            <span v-for="(n, i) in NAV" :key="n" class="a-nav" :class="{ 'is-on': i === 0 }">
              {{ n }}
            </span>
          </aside>
          <div class="a-main">
            <div class="a-top">
              <div class="a-title">
                <b>量化方案选型</b>
                <span>端侧目标检测 · 截止 11-29</span>
              </div>
              <span class="a-btn">新建任务</span>
            </div>
            <div class="a-body">
              <ul class="a-list">
                <li v-for="r in ROWS" :key="r.name" class="a-row" :class="`is-${r.state}`">
                  <i class="a-chip" :class="`is-${r.state}`">{{ r.label }}</i>
                  <span class="a-name">{{ r.name }}</span>
                  <i class="a-ava">{{ r.who }}</i>
                  <span class="a-due">{{ r.due }}</span>
                </li>
              </ul>
              <div class="a-panel">
                <span class="a-label">参与度 · 仅供参考</span>
                <div class="a-bars">
                  <i v-for="(v, i) in BARS" :key="i" :style="{ '--v': v }"></i>
                </div>
                <span class="a-note">不构成科研贡献评价。</span>
              </div>
            </div>
          </div>
        </div>

        <footer class="tile-meta">
          <div class="tile-swatches">
            <i v-for="(c, i) in paletteOf(t)" :key="i" :style="{ background: c }"></i>
            <span class="tile-type" :style="{ fontFamily: t.vars['--fd'] }">永 Aa</span>
            <span class="tile-type" :style="{ fontFamily: t.vars['--fm'] }">0123</span>
          </div>
          <dl>
            <dt>标志</dt>
            <dd>{{ t.signature }}</dd>
            <dt>风险</dt>
            <dd>{{ t.risk }}</dd>
            <dt>适配</dt>
            <dd>
              日常界面 {{ t.operate }}/5 · 落地成本 {{ t.effort }}/5
              <span class="tile-dots" :style="fitBar(t)"></span>
            </dd>
          </dl>
        </footer>
      </article>
    </div>
  </div>
</template>

<style>
/* 样本墙自身保持中性，避免干扰对各方向的判断 */
.lab {
  --lab-ink: #1c1f23;
  --lab-ink2: #5b6168;
  min-height: 100%;
  padding: 32px 24px 64px;
  font-family:
    -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei',
    sans-serif;
  color: var(--lab-ink);
  background: #e9ebee;
}

.lab-head {
  max-width: 1480px;
  margin: 0 auto 20px;
}

.lab-head h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
}

.lab-head p {
  max-width: 62em;
  margin: 6px 0 14px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--lab-ink2);
}

.lab-filter {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.lab-filter button {
  padding: 5px 12px;
  border: 1px solid #c9ced4;
  border-radius: 999px;
  background: #fff;
  color: var(--lab-ink2);
  font-size: 13px;
  cursor: pointer;
}

.lab-filter button.is-on {
  border-color: var(--lab-ink);
  background: var(--lab-ink);
  color: #fff;
}

.lab-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(440px, 1fr));
  gap: 20px;
  max-width: 1480px;
  margin: 0 auto;
}

/* ---------- 样本外壳 ---------- */
.tile {
  overflow: hidden;
  border: 1px solid #d3d7dc;
  border-radius: 10px;
  background: var(--bg);
  color: var(--on-bg, var(--ink));
  box-shadow: 0 10px 30px -18px rgb(0 0 0 / 35%);
}

.tile-head {
  padding: 16px 18px 12px;
}

.tile-family,
.tile-head p,
.tile-meta dl {
  font-size: 12px;
  color: var(--on-bg2, var(--ink2));
}

.tile-head p,
.tile-meta dl {
  font-size: 13px;
}

.tile-meta dl {
  font-size: 12px;
}

.tile-head h2 {
  margin: 2px 0 0;
  font-family: var(--fd);
  font-size: 24px;
  font-weight: 700;
  line-height: 1.3;
}

.tile-head p {
  margin: 6px 0 0;
  line-height: 1.6;
}

.tile-meta {
  padding: 12px 18px 16px;
  font-size: 12px;
  line-height: 1.6;
}

.tile-swatches {
  display: flex;
  gap: 4px;
  align-items: center;
  margin-bottom: 8px;
}

.tile-swatches i {
  width: 18px;
  height: 18px;
  border: 1px solid rgb(0 0 0 / 12%);
  border-radius: 3px;
}

.tile-type {
  margin-left: 8px;
  font-size: 18px;
}

.tile-meta dl {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  gap: 2px 8px;
  margin: 0;
  color: var(--ink2);
}

.tile-meta dt {
  font-weight: 600;
  color: var(--on-bg, var(--ink));
}

.tile-meta dd {
  margin: 0;
}

.tile-dots {
  display: inline-block;
  width: 60px;
  height: 6px;
  margin-left: 8px;
  vertical-align: 2px;
}

/* ---------- 样本里的「应用」：所有方向共用同一结构 ---------- */
.tile-app {
  display: grid;
  grid-template-columns: 60px minmax(0, 1fr);
  margin: 0 14px;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--r);
  background: var(--surface);
}

.a-side {
  display: grid;
  gap: 8px;
  align-content: start;
  justify-items: center;
  padding: 10px 4px;
  border-right: 1px solid var(--line);
}

.a-brand {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  margin-bottom: 4px;
  border-radius: var(--rc);
  background: var(--accent);
  color: #fff;
  font-family: var(--fd);
  font-size: 15px;
  font-weight: 700;
}

.a-nav {
  padding: 2px 7px;
  border-radius: var(--rc);
  color: var(--ink2);
  font-family: var(--fd);
  font-size: 11px;
  white-space: nowrap;
}

.a-nav.is-on {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--ink);
  font-weight: 600;
}

.a-main {
  min-width: 0;
}

.a-top {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--line);
}

.a-title b {
  display: block;
  font-family: var(--fd);
  font-size: 14px;
  font-weight: 700;
}

.a-title span {
  display: block;
  font-family: var(--fm);
  font-size: 11px;
  color: var(--ink2);
}

.a-btn {
  padding: 5px 11px;
  border-radius: var(--rc);
  background: var(--accent);
  color: #fff;
  font-family: var(--fd);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.a-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 116px;
}

.a-list {
  margin: 0;
  padding: 4px 0;
  list-style: none;
}

.a-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  gap: 6px;
  align-items: center;
  padding: 6px 12px;
  border-bottom: 1px dashed var(--line);
  font-family: var(--fd);
  font-size: 12px;
}

.a-row:last-child {
  border-bottom: 0;
}

.a-chip {
  padding: 1px 6px;
  border: 1px solid currentColor;
  border-radius: var(--rc);
  font-size: 11px;
  font-style: normal;
  line-height: 1.5;
  white-space: nowrap;
}

.a-chip.is-doing {
  color: var(--accent2);
}

.a-chip.is-done {
  color: var(--c3);
}

.a-chip.is-late {
  color: var(--accent);
}

.a-chip.is-todo {
  color: var(--ink2);
}

.a-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.a-ava {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--ink);
  color: var(--bg);
  font-size: 10px;
  font-style: normal;
  font-weight: 600;
}

.a-due {
  font-family: var(--fm);
  font-size: 11px;
  color: var(--ink2);
}

.a-panel {
  padding: 10px;
  border-left: 1px solid var(--line);
}

.a-label {
  font-family: var(--fd);
  font-size: 11px;
  font-weight: 600;
}

.a-bars {
  display: grid;
  gap: 4px;
  margin: 8px 0;
}

.a-bars i {
  width: calc(var(--v) * 100%);
  height: 8px;
  border-radius: var(--rc);
  background: var(--accent);
  opacity: calc(0.35 + var(--v) * 0.65);
}

.a-note {
  font-family: var(--fd);
  font-size: 10px;
  line-height: 1.5;
  color: var(--ink2);
}

/* ---------- 各方向的结构修饰 ---------- */

/* 分隔线代替卡片 */
.m-rule .tile-app {
  border: 0;
  border-top: 2px solid var(--ink);
  border-bottom: 1.5px solid var(--ink);
  border-radius: 0;
}

.m-rule .a-row {
  border-bottom-style: solid;
}

.m-rule .a-btn {
  border: 1px solid var(--accent);
  background: #fff;
  color: var(--accent);
}

/* 顶边与侧边的发丝刻度 */
.m-ticks .a-top {
  background: repeating-linear-gradient(to right, var(--ink2) 0 1px, transparent 1px 8px) right
    bottom / 100% 5px no-repeat;
}

/* 方格纸：暖（记录本）、冷（记录仪） */
.m-grid-warm .tile-app,
.m-grid-cool .tile-app {
  background-image:
    linear-gradient(to right, color-mix(in srgb, var(--ink) 10%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--ink) 10%, transparent) 1px, transparent 1px);
  background-size: 16px 16px;
}

/* 贴上去的打印件 */
.m-tape .a-panel {
  position: relative;
  background: #fffef9;
  box-shadow: 0 4px 10px -4px rgb(31 45 74 / 45%);
  transform: rotate(-1.2deg);
}

.m-tape .a-panel::before {
  content: '';
  position: absolute;
  top: -6px;
  left: 50%;
  width: 46px;
  height: 12px;
  background: rgb(224 180 34 / 45%);
  transform: translateX(-50%) rotate(2deg);
}

/* 红头文件的版头红线 */
.m-redline .a-title b {
  color: var(--accent);
  font-size: 16px;
  letter-spacing: 0.2em;
}

.m-redline .a-top {
  border-bottom: 3px solid var(--accent);
}

.m-redline .a-btn {
  border: 1px solid var(--accent);
  border-radius: 50%;
  background: transparent;
  color: var(--accent);
}

/* 标准手册：所有块都描边 */
.m-boxed .a-side,
.m-boxed .a-panel,
.m-boxed .a-top {
  border: 1px solid var(--line);
}

.m-boxed .a-row {
  border-bottom-style: solid;
}

/* 硬投影：小（档案）与大（粗野） */
.m-offset-sm .tile-app,
.m-offset .tile-app {
  box-shadow: 3px 3px 0 var(--ink);
}

.m-offset .tile-app {
  border: 2px solid var(--line);
  box-shadow: 6px 6px 0 var(--line);
}

.m-offset .a-btn,
.m-offset .a-chip {
  border-width: 2px;
  box-shadow: 2px 2px 0 var(--line);
}

.m-offset .a-chip.is-late {
  background: var(--accent2);
  color: #fff;
}

.m-border2 .a-btn {
  box-shadow: 3px 3px 0 var(--ink);
}

/* 内阴影的柔性拟态 */
.m-inset .tile-app,
.m-inset .a-panel {
  border: 0;
  box-shadow:
    inset 1px 1px 2px rgb(255 255 255 / 90%),
    inset -1px -1px 3px rgb(87 107 138 / 12%),
    0 8px 18px -12px rgb(87 107 138 / 40%);
}

.m-inset .a-side,
.m-inset .a-top {
  border: 0;
}

.m-pastel .a-chip {
  border: 0;
  background: color-mix(in srgb, currentColor 18%, white);
  font-weight: 600;
}

/* 玻璃面板与彩色雾面 */
.m-mesh .tile-app {
  background-image:
    radial-gradient(60% 80% at 10% 0%, rgb(109 94 252 / 28%), transparent 60%),
    radial-gradient(50% 70% at 100% 20%, rgb(56 189 248 / 30%), transparent 60%),
    radial-gradient(70% 80% at 50% 110%, rgb(240 171 252 / 35%), transparent 60%);
}

.m-glass .a-side,
.m-glass .a-panel,
.m-glass .a-top {
  border: 1px solid var(--line);
  background: rgb(255 255 255 / 55%);
  backdrop-filter: blur(10px);
}

/* 多色笔迹 */
.m-traces .a-bars i {
  height: 3px;
  border-radius: 0;
  opacity: 1;
  background: var(--accent);
  transform: skewX(-38deg);
}

.m-traces .a-bars i:nth-child(2n) {
  background: var(--accent2);
}

.m-traces .a-bars i:nth-child(3n) {
  background: var(--c3);
}

/* 冷峻的仪表：硬边界 */
.m-crisp .a-btn {
  border-radius: 2px;
  letter-spacing: 0.04em;
}

.m-crisp .a-h1,
.m-crisp .a-title b {
  font-stretch: condensed;
  letter-spacing: 0.02em;
}

/* 地铁线路：导航与任务行都是带站点的线路 */
.m-metro .a-side {
  border-right: 0;
}

.m-metro .a-nav {
  padding: 3px 0;
  border-left: 5px solid var(--line);
  border-radius: 0;
}

.m-metro .a-nav.is-on {
  border-left-color: var(--accent);
  background: transparent;
}

.m-metro .a-nav:nth-child(3) {
  border-left-color: var(--accent2);
}

.m-metro .a-nav:nth-child(4) {
  border-left-color: var(--c3);
}

.m-metro .a-row {
  position: relative;
  border-bottom: 0;
}

.m-metro .a-row::before {
  content: '';
  position: absolute;
  top: 50%;
  right: 12px;
  left: 12px;
  border-top: 5px solid var(--line);
}

.m-metro .a-row.is-doing::before {
  border-top-color: var(--accent2);
}

.m-metro .a-row.is-late::before {
  border-top-color: var(--accent);
}

.m-metro .a-row > * {
  position: relative;
  z-index: 1;
  padding: 0 3px;
  background: var(--surface);
}

/* 翻牌：逐字小牌 */
.m-flap .a-chip,
.m-flap .a-due {
  padding: 3px 5px;
  border: 1px solid #3a3d45;
  border-radius: 3px;
  background: #0c0d10
    linear-gradient(to bottom, transparent 48%, #3a3d45 48%, #3a3d45 52%, transparent 52%);
  color: var(--accent);
  letter-spacing: 0.12em;
}

/* 终端：提示符与状态栏 */
.m-prompt .a-row::before {
  content: '>';
  color: var(--accent);
  font-family: var(--fm);
}

.m-prompt .a-title b::before {
  content: '~/project ';
  color: var(--accent2);
  font-family: var(--fm);
  font-size: 11px;
  font-weight: 400;
}

/* 审阅：差异底色 */
.m-shadow-soft .tile-app {
  box-shadow: 0 6px 18px -10px rgb(31 35 40 / 35%);
}

.m-diff .a-row.is-done {
  background: color-mix(in srgb, var(--accent2) 14%, transparent);
}

.m-diff .a-row.is-late {
  background: color-mix(in srgb, var(--c3) 12%, transparent);
}

.m-diff .a-row {
  border-bottom: 0;
}

/* 学报：横格线 */
.m-lines .a-list {
  background: repeating-linear-gradient(to bottom, transparent 0 27px, var(--line) 27px 28px);
}

/* 瑞士网格：可见的分栏线 */
.m-gridlines .a-main {
  background: repeating-linear-gradient(to right, var(--line) 0 1px, transparent 1px 36px);
}

.m-gridlines .a-row,
.m-gridlines .a-top,
.m-gridlines .a-title b {
  background: var(--surface);
}

.m-gridlines .a-title b {
  font-size: 20px;
  letter-spacing: -0.02em;
}

/* 包豪斯：几何形状态 */
.m-shapes .a-chip {
  width: 14px;
  height: 14px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: var(--c3);
  color: transparent;
  overflow: hidden;
}

.m-shapes .a-chip.is-doing {
  border-radius: 50%;
  background: var(--accent2);
}

.m-shapes .a-chip.is-late {
  border-radius: 0;
  background: var(--accent);
  clip-path: polygon(50% 0, 100% 100%, 0 100%);
}

.m-shapes .a-chip.is-todo {
  background: var(--ink);
}

/* 等高线 */
.m-contour .tile-app {
  background-image: repeating-radial-gradient(
    ellipse 120% 90% at 100% 0%,
    transparent 0 9px,
    color-mix(in srgb, var(--accent) 38%, transparent) 9px 10px
  );
}

.m-contour .a-panel,
.m-contour .a-top {
  background: var(--surface);
}

/* 红砖侧栏与水磨石面板 */
.m-brick .a-side {
  background-image:
    linear-gradient(to right, rgb(255 255 255 / 22%) 1px, transparent 1px) 0 0 / 20px 100%,
    linear-gradient(to bottom, var(--bg) 1px, transparent 1px) 0 0 / 100% 12px,
    linear-gradient(
      to bottom,
      var(--accent) 0 50%,
      color-mix(in srgb, var(--accent) 78%, black) 50% 100%
    );
  background-size:
    20px 100%,
    100% 12px,
    100% 12px;
}

.m-brick .a-brand {
  border-radius: 0;
}

/* 星图：星点与连线 */
.m-stars .tile-app {
  background-image:
    radial-gradient(circle 1px at 12% 20%, var(--ink) 98%, transparent),
    radial-gradient(circle 1px at 78% 12%, var(--ink) 98%, transparent),
    radial-gradient(circle 1.5px at 60% 80%, var(--accent) 98%, transparent),
    radial-gradient(circle 1px at 30% 64%, var(--ink2) 98%, transparent),
    radial-gradient(circle 1px at 90% 56%, var(--ink2) 98%, transparent);
}

.m-stars .a-bars i {
  height: 1px;
  background: var(--accent2);
  opacity: 1;
}

@media (max-width: 520px) {
  .lab-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
