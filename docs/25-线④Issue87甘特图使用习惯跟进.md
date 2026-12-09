# 线④ Issue #87：甘特图使用习惯跟进

Issue：[Issue #87：甘特图使用习惯跟进：行序反向、点击跳转、跨年刻度](https://github.com/ahawzlc/se2026-research-platform/issues/87)

## 实现

- 甘特数据继续按截止日升序排列；ECharts 类目轴设置 `inverse: true`，保证最早截止的里程碑显示在最上方。
- 点击里程碑区间时使用当前 series/data index 映射回原始里程碑行，跳转至项目管理页，并通过 `projectId` 与 `milestoneId` 打开对应项目的里程碑弹窗。今天参考线不作为可点击目标。
- 当时间轴最小值与最大值跨年时，刻度显示 `YYYY-MM-DD`；单年仍用 `MM-DD`。ECharts 显式启用 `useUTC: true`，保证东八区等非 UTC 环境下刻度、柱端点、今天线和标签保持同一日期口径。
- 里程碑名称列宽放宽至 240px 并允许换行，图表按行数增长高度，避免 1366/1920 宽屏下长名称被截断或多行标签重叠。
- 不修改后端接口、数据库结构或依赖。

## 自动化验证

- 纯逻辑用例覆盖升序里程碑映射、无效索引与参考线过滤，以及跨年日期格式；既有起始日回退和状态测试继续保留。
- 新增 `gantt-timezone.test.ts`：在 `TZ=Asia/Shanghai` 下运行真实 ECharts SVG SSR，确认 `2026-12-29` 刻度存在、`2027-01-05` 标签正确，且截止柱端点与同日刻度像素差为 0。 Full suite after rebase: Vitest 107/107 (12 files), legacy 45/45, typecheck, lint, build passed. Browser recheck after UTC/label layout edits remains pending.
- D-2 合入 develop 后，Windows 主机 Vitest 107/107（12 个文件），历史 Node 测试 45/45，typecheck、lint、build 均通过。
- Ubuntu Firefox 登录态页面验收通过：最早截止节点置顶；点击柱子打开对应项目的里程碑管理弹窗并高亮目标；跨年项目刻度显示完整年份。复核意见要求的 Asia/Shanghai 真 ECharts 日期口径由 SSR 回归测试覆盖；长名称换行布局已实现，需浏览器补确认无截断/重叠。

## 浏览器验收清单

1. 最早截止的里程碑显示在顶部，以下按截止日期递增。
2. 点击区间柱打开对应项目的里程碑管理弹窗，目标行有高亮。
3. 跨年项目时间轴能区分年份。
