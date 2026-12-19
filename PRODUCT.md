# Product

<!-- impeccable:product-schema 1 -->

> 本文件由仓库证据整理（README、docs/01–03、docs/08、docs/12–15、前端源码），每条注明出处。
> **尚未经负责人确认**；标「〔待确认〕」的是未决事项，不要当作已定事实。

## Platform

web

## Users

- 本科生科研团队（课题组）的成员与组长，在课题组内协作推进科研项目并留下过程记录。（README.md:3）
- 角色只存在于课题组内部：组长（owner）、管理员（admin）、成员（member）。没有平台级管理员，也没有「导师」角色——该词不得出现在界面文案中。（docs/02 §二；docs/14 #122）
- 一个用户可同时属于多个课题组；注册开放，邮箱可选。（docs/01 §三、§认证）
- 〔待确认〕日常真实使用与课程验收/演示，哪一个是本轮优化优先服务的场景。

## Product Purpose

- 为本科生科研团队提供协作工具底座：课题组、项目、任务、文献、会议、成果。（README.md:3）
- 在业务数据之上沉淀行为埋点，形成成员参与度画像，让团队的协作过程可见。（README.md:3）
- 参与度是团队协作过程的可视化参考，不构成任何形式的科研贡献评价，也不作绩效、署名顺序或考核依据。（docs/03 §一）

## Positioning

- 优先解决课题组内部的项目推进、研究对象关联和过程记录，不追求复刻通用办公套件。（docs/13 L9）
- 与通用办公套件的差别：数据都落在科研对象上——项目、任务、文献、会议、成果互相引用并沉淀参与度，而不是通用工具的拼接。（由 docs/13 L9 与对标表归纳）
- 明确不做：在线协同编辑器与通用 wiki、通用多维表格、任意表单或多级分支的通用审批流、OKR 与个人绩效。（docs/13 L18–L20、L22）

## Operating Context

- 主线工作流：建组与邀请码入组 → 建项目（可提交立项审批）→ 任务看板、里程碑与甘特图 → 文献沉淀 → 会议、AI 纪要、待办转任务 → 成果登记（可提交上报审批）→ 参与度分析、CSV 导出与周报。
- 协作与沟通：组队广场（招募与申请）、私信、项目与会议讨论区、通知中心。
- 治理：审批中心（立项、成果上报）、课题组成员与角色管理。
- 使用环境：桌面浏览器；团队走查覆盖 Edge / Chrome / Firefox × 1366×768、1920×1080。（docs/15 §T-4）
- 界面语言：仅中文。

## Capabilities and Constraints

- 表结构冻结：改表须在同一 PR 内依次同步 docs/02 → deploy/mysql/init/01-schema.sql → backend/prisma/schema.prisma；禁止 prisma migrate / db push。（docs/12 §0.3、docs/08 §三）
- 审批语义固定：none → pending → approved / rejected；驳回后重提为新建审批单；不可自审；跨课题组不可见；待审或被驳回的项目不能新建任务/里程碑、不能改状态、不能删除。（docs/01 §审批中心）
- 参与度口径固定：私信、登录与停留、广场行为、待审或被驳回的成果不计入。（docs/03 §五）
- 文案术语：界面统一写「参与度画像 / 活跃度分布」，不得出现「贡献度得分 / 贡献排名 / 贡献度考核」与「导师」。（docs/03 §一、docs/08 §三）
- 流程约束：新接口先更新 docs/01，再写代码。（docs/12 §0.5）
- 〔待确认〕视觉范围：#129 卡面写明「不做重绘、对齐 U-2 设计 Token」；负责人本轮目标是彻底的前端设计与重构。在现有视觉身份上精修，还是允许重设计，动手前需与团队确认。
- 〔待确认〕必须保留的工程约束：Element Plus 组件库、U-2 的 `--app-*` 设计 Token、U-1 的「项目与课题组 / 广场与沟通」双域信息架构——目前只是现状，尚未确认为约束。
- 工程现状：前端在 `frontend/`（Vue 3、Element Plus、Vite、TypeScript），后端在 `backend/`（NestJS、Prisma、MySQL）。

## Brand Commitments

- **品牌冻结状态**：已冻结 v2 终稿（2026-12-17），详见 `docs/27-品牌命名与视觉标识冻结规范.md`。
- 英文主品牌名：**Labloom**；中文品牌名：**研织**（仅用于文档与答辩）；组合锁字：**Labloom · 研织**。
- **界面只用 Labloom**：负责人 2026-12-17 决定，前端界面里不出现中文名「研织」，一律写 Labloom 并配冻结的 Logo。
- 产品全称（描述用）：Labloom 研织 · 校园科研项目协作与成果管理平台。
- 冻结视觉资产（v2 蓝紫渐变突破四芒星 + 45° 斜切双 L 框）：
  - `frontend/public/favicon.svg`（已同步替换为 Labloom v2 纯白底矢量图标）
  - `frontend/src/assets/brand/labloom-icon.svg`（纯白圆角方框矢量 App Icon）
  - `frontend/src/assets/brand/labloom-mark.svg`（透明背景纯图形矢量 Mark，含负空间遮罩）
  - `frontend/src/assets/brand/labloom-icon.jpg`（1024×1024 v2 定稿视觉参考图）
- 冻结主视觉色板：白底 `#FFFFFF`（描边 `#E2E8F0`）+ **主视觉蓝紫渐变四芒星** `#2563EB → #4F46E5 → #8B5CF6` + 辅助双 L（明钴蓝 `#3B82F6` / 天青蓝 `#38BDF8`）。
- 已接入（2026-12-17）：`frontend/index.html` 标题与描述、路由标题基名、`BasicLayout.vue` 侧栏品牌锁字、对外首页、登录/注册页、个人工作台均为 Labloom（图标资产已原位替换为 v2 终稿）。

## Evidence on Hand

- 界面截图：`docs/screenshots/`（按功能线命名）与 `docs/images/`。
- 设计 Token：`frontend/src/styles/tokens.css`（U-2）。
- 没有用户调研、可用性测试或访谈记录。

## Product Principles

1. 协作过程可见，但不评价个人。（docs/03 §一）
2. 围绕课题组内的项目推进组织一切，不复刻通用办公套件。（docs/13 L9）
3. 文档与冻结口径是契约：先改文档，再改代码。（docs/12 §0.5）

## Accessibility & Inclusion

- 仓库文档中没有无障碍要求，也没有成文的浏览器支持矩阵。
- 〔待确认〕是否在本轮建立无障碍目标。
