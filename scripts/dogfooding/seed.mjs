/**
 * 自举数据脚本：把 SE2026 项目组开发本平台的全过程录入平台本身（本地 v1.1-demo 实例）。
 *
 *   node seed.mjs           录入（幂等：已完成的步骤记在 .state.json，重复执行只补缺）
 *   node seed.mjs status    打印课题组下的关键计数
 *
 * 口径：成员、课题组、项目、里程碑、任务、会议、成果都经真实接口写入（通知 / 埋点 / 会话由后端自己生成），
 * 每一步写完立即把这一步新建的行盖回真实发生时间（UTC），所以行为流水的日期与 GitHub 记录一致。
 * 只做增量，不触碰库里原有的演示视频数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE ?? 'http://localhost:8080/api/v1';
/** 四个账号的密码；线上账号用 SEED_PASSWORD 传入 */
const PASSWORD = process.env.SEED_PASSWORD ?? '';
/** 目标库容器 / 口令 / 库名可用环境变量覆盖（默认指向 v1.1-demo 部署） */
const DB_CONTAINER = process.env.DB_CONTAINER ?? 'se2026-mysql';
const DB_ROOT_PASSWORD = process.env.DB_ROOT_PASSWORD ?? '';
const DB_NAME = process.env.DB_NAME ?? 'se2026';
const STATE_FILE = process.env.STATE_FILE ? path.resolve(process.env.STATE_FILE) : path.join(HERE, '.state.json');
const REPO = 'ahawzlc/se2026-research-platform';
const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : { done: {}, ids: {} };
const save = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
const id = (key) => state.ids[key];
const put = (key, value) => { state.ids[key] = value; save(); return value; };

// ---------------------------------------------------------------- 成员
const MEMBERS = [
  { key: 'wangzelong', login: 'ahawzlc', name: '王泽隆', role: '组长 · 线① 平台与质量线', bio: 'SE2026 课程项目组长 · 线① 平台与质量线：架构与部署、CI/CD、通知与实时通道、运维与安全，负责全部 PR 的审查与合并。' },
  { key: 'zhangzhengyuan', login: 'Zhang-Zhengyuan', name: '张正远', role: '线② 社区线 / 科研流程线', bio: 'SE2026 课程项目组员 · 线② 社区线 / 科研流程线：参与度统计与画像、组队广场、项目立项与成果上报审批流。' },
  { key: 'huangsonglin', login: 'hyrs-14-s', name: '黄松林', role: '线③ 沟通线', bio: 'SE2026 课程项目组员 · 线③ 沟通线：项目与任务看板、任务评论与统一会话、个人主页与好友私信、会议讨论区与 AI 纪要。' },
  { key: 'liuziming', login: 'Iclace', name: '刘子铭', role: '线④ 会议与效率线', bio: 'SE2026 课程项目组员 · 线④ 会议与效率线：文件 / 文献 / 会议 / 成果、会议日历与提醒、我的待办、甘特图与前端视觉统一。' },
];
const byLogin = Object.fromEntries(MEMBERS.map((m) => [m.login, m]));
const byKey = Object.fromEntries(MEMBERS.map((m) => [m.key, m]));
/** 事实文件里的负责人写法不统一（登录名 / git 作者名 / 中文名），统一成登录名 */
const resolveLogin = (x) => {
  const s = String(x ?? '').trim();
  const low = s.toLowerCase();
  if (!low) return 'ahawzlc';
  if (low === 'zhengyuan zhang') return 'Zhang-Zhengyuan';
  return MEMBERS.find((m) => [m.login, m.key, m.name].some((v) => v.toLowerCase() === low))?.login ?? s;
};
const uid = (login) => { const v = id(`user:${byLogin[login].key}`); if (!v) throw new Error(`缺少用户 ${login}`); return v; };
const tok = (login) => { const v = state.tokens?.[byLogin[login].key]; if (!v) throw new Error(`缺少令牌 ${login}`); return v; };

// ---------------------------------------------------------------- 基础设施
async function api(pathname, { method, token, body } = {}) {
  method ??= body === undefined ? 'GET' : 'POST';
  const res = await fetch(BASE + pathname, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({ code: res.status, message: `HTTP ${res.status}` }));
  if (json.code !== 0) throw new Error(`${method} ${pathname} -> ${json.code} ${json.message}`);
  return json.data;
}

function sql(query) {
  const r = spawnSync('docker', ['exec', '-i', DB_CONTAINER, 'mysql', '-uroot', `-p${DB_ROOT_PASSWORD}`, '--default-character-set=utf8mb4', '-N', '-B', DB_NAME], { input: query, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`SQL 失败：${r.stderr}`);
  return r.stdout.split('\n').filter((l) => l.length).map((l) => l.split('\t'));
}

const p2 = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
/** 北京时间某日某时刻 → Date（库内统一存 UTC） */
const bj = (date, time = '10:00') => new Date(`${date}T${time}:00+08:00`);

const WATCH = [
  ['user', ['created_at', 'updated_at']], ['team', ['created_at', 'updated_at']], ['team_member', ['created_at', 'updated_at']],
  ['project', ['created_at', 'updated_at']], ['project_member', ['created_at', 'updated_at']], ['milestone', ['created_at', 'updated_at']],
  ['task', ['created_at', 'updated_at']], ['task_assignee', ['created_at']],
  ['literature', ['created_at', 'updated_at']], ['literature_tag', ['created_at']],
  ['meeting', ['created_at', 'updated_at', 'minutes_updated_at']], ['meeting_attendee', ['created_at']],
  ['achievement', ['created_at', 'updated_at']], ['achievement_member', ['created_at', 'updated_at']],
  ['conversation', ['created_at', 'updated_at']], ['conversation_member', ['created_at', 'updated_at', 'last_read_at']], ['message', ['created_at']],
  ['activity_log', ['created_at']],
  ['community_post', ['created_at', 'updated_at']], ['community_post_tag', ['created_at']], ['team_application', ['created_at', 'updated_at', 'handled_at']],
  ['friendship', ['created_at', 'updated_at', 'handled_at']], ['notification', ['created_at', 'updated_at']],
  ['approval', ['created_at', 'updated_at', 'decided_at']],
];

/**
 * SEED_SCOPED=1（线上）：盖时间戳只动这四个人 / 这个课题组自己的行——
 * 线上库里别的真实用户在同一时刻写的行不能被一起改掉。
 */
const SCOPED = process.env.SEED_SCOPED === '1';
function scopeOf(table) {
  const U = MEMBERS.map((m) => id(`user:${m.key}`)).filter(Boolean).join(',') || '0';
  const T = Number(id('team') ?? 0);
  const P = `(SELECT \`id\` FROM \`project\` WHERE \`team_id\` = ${T})`;
  const K = `(SELECT \`id\` FROM \`task\` WHERE \`project_id\` IN ${P})`;
  const M = `(SELECT \`id\` FROM \`meeting\` WHERE \`project_id\` IN ${P})`;
  const POSTS = `(SELECT \`id\` FROM \`community_post\` WHERE \`user_id\` IN (${U}))`;
  const C = `(SELECT \`conversation_id\` FROM (SELECT \`conversation_id\` FROM \`conversation_member\` GROUP BY \`conversation_id\` HAVING SUM(\`user_id\` IN (${U})) = COUNT(*)) AS \`own\`)`;
  const own = {
    user: `\`id\` IN (${U})`,
    team: `\`id\` = ${T}`,
    team_member: `\`team_id\` = ${T}`,
    project: `\`team_id\` = ${T}`,
    project_member: `\`project_id\` IN ${P}`,
    milestone: `\`project_id\` IN ${P}`,
    task: `\`project_id\` IN ${P}`,
    task_assignee: `\`task_id\` IN ${K}`,
    literature: `\`team_id\` = ${T}`,
    literature_tag: `\`literature_id\` IN (SELECT \`id\` FROM \`literature\` WHERE \`team_id\` = ${T})`,
    meeting: `\`project_id\` IN ${P}`,
    meeting_attendee: `\`meeting_id\` IN ${M}`,
    achievement: `\`project_id\` IN ${P}`,
    achievement_member: `\`achievement_id\` IN (SELECT \`id\` FROM \`achievement\` WHERE \`project_id\` IN ${P})`,
    conversation: `\`id\` IN ${C}`,
    conversation_member: `\`conversation_id\` IN ${C}`,
    message: `\`conversation_id\` IN ${C}`,
    activity_log: `\`user_id\` IN (${U})`,
    community_post: `\`user_id\` IN (${U})`,
    community_post_tag: `\`post_id\` IN ${POSTS}`,
    team_application: `(\`post_id\` IN ${POSTS} OR \`user_id\` IN (${U}))`,
    friendship: `(\`requester_id\` IN (${U}) AND \`addressee_id\` IN (${U}))`,
    notification: `\`user_id\` IN (${U})`,
    approval: `\`team_id\` = ${T}`,
  };
  return own[table] ?? '0';
}

/** 把自 t0 起新建 / 被改动过的行，时间列盖成 when */
function stamp(t0, when) {
  const t = fmt(t0);
  const s = fmt(when);
  const stmts = ['SET NAMES utf8mb4;'];
  for (const [table, cols] of WATCH) {
    stmts.push(`UPDATE \`${table}\` SET ${cols.map((c) => `\`${c}\` = IF(\`${c}\` >= '${t}', '${s}', \`${c}\`)`).join(', ')} WHERE ${cols.map((c) => `\`${c}\` >= '${t}'`).join(' OR ')}${SCOPED ? ` AND (${scopeOf(table)})` : ''};`);
  }
  sql(stmts.join('\n'));
}

/** 一步真实事件：先执行接口调用，再把新建的行盖回发生时间 */
async function event(key, when, fn, { quiet } = {}) {
  if (state.done[key]) return false;
  const t0 = new Date(Math.floor((Date.now() - 5000) / 1000) * 1000 - 1000);
  await fn();
  stamp(t0, when);
  state.done[key] = true;
  save();
  if (!quiet) console.log(`  + ${key}  @ ${fmt(when)}`);
  return true;
}

// ---------------------------------------------------------------- 外部事实
const readJson = (file) => (fs.existsSync(path.join(HERE, file)) ? JSON.parse(fs.readFileSync(path.join(HERE, file), 'utf8')) : null);
// gh-export/ 是 2026-12-17 10:05 的首跑快照；gh-export2/ 是其后增量的逐个 PR / issue 抓取
const prs = Object.fromEntries([
  ...(readJson('gh-export/prs.json') ?? []),
  ...[134, 135, 136].map((n) => readJson(`gh-export2/pr-${n}.json`)).filter(Boolean),
].map((p) => [p.number, p]));
const FACT_FILES = ['facts/line2-zhangzhengyuan.json', 'facts/line3-hyrs.json', 'facts/line4-iclace.json', 'facts/line1-ahawzlc.json'];

const PHASE_LABEL = { 1: '阶段一 · 四条纵向切片', 2: '阶段二 · 一人一线制', 3: '阶段三 · v1.2 验收整改', 4: '阶段四 · 第四阶段规划（2026-12-17，Issue #127–#133）' };
const PRIO = { P0: 'high', P1: 'high', P2: 'medium', P3: 'low' };

/** 汇总四份事实文件里的卡片（按线主文件优先，跨文件重复的 PR 只记一次） */
function loadCards() {
  const cards = [];
  const claimed = new Map();
  const seenKey = new Set();
  let n = 0;
  for (const file of FACT_FILES) {
    const facts = readJson(file);
    if (!facts) { console.log(`  · 缺 ${file}，跳过`); continue; }
    for (const raw of facts.cards ?? []) {
      const card = { ...raw, owner: resolveLogin(raw.owner ?? facts.member), key: `${raw.phase}|${raw.id}`, line: raw.line ?? '' };
      if (!card.title || card.key === '3|G-2+') continue; // G-2+ 与 G-2 是同一份文档（PR #112），只留一张
      const nums = (card.prs ?? []).map((p) => p.n).filter(Boolean);
      const firstOwner = nums.map((n2) => claimed.get(n2)).find(Boolean);
      // 另一份文件里已有人用同一批 PR 立了卡，且这张卡没有新 PR → 重复，不录
      if (nums.length && firstOwner && firstOwner.file !== file && nums.every((n2) => claimed.get(n2)?.file === firstOwner.file)) continue;
      while (seenKey.has(card.key)) card.key += '*';
      seenKey.add(card.key);
      for (const n2 of nums) if (!claimed.has(n2)) claimed.set(n2, { file });
      const merged = nums.map((n2) => prs[n2]?.mergedAt).filter(Boolean).sort();
      const opened = nums.map((n2) => prs[n2]?.createdAt).filter(Boolean).sort();
      card.start = card.start ?? (opened[0] ?? '2026-11-03').slice(0, 10);
      card.finish = card.status === 'done' ? (card.finish ?? (merged[merged.length - 1] ?? card.start).slice(0, 10)) : null;
      card.nums = nums;
      card.order = n++;
      cards.push(card);
    }
  }
  return cards;
}

const LINE_NAME = (card) => (card.phase === 1
  ? ({ A: 'A 线 账号与课题组', B: 'B 线 项目与任务', C: 'C 线 文献 / 会议 / 成果 / 消息', D: 'D 线 参与度分析', W: 'A 线 架构 / Git / 部署支撑', S: 'A 线 架构 / Git / 部署支撑' }[card.id[0]] ?? '跨线支撑')
  : ({ '线①': '线① 平台与质量线', '线②': '线② 社区线 / 科研流程线', '线③': '线③ 沟通线', '线④': '线④ 会议与效率线' }[card.line] ?? card.line));
const taskTitle = (card) => (card.phase >= 3 ? (card.title.startsWith('[') ? card.title : `[${card.id}] ${card.title}`) : `${card.id} ${card.title}`);

function taskDescription(card) {
  const lines = [`${PHASE_LABEL[card.phase] ?? ''} · ${LINE_NAME(card)} · 负责人 ${byLogin[card.owner]?.name ?? card.owner}`, '', card.summary ?? ''];
  if (card.details?.length) lines.push('', '要点：', ...card.details.map((d) => `- ${d}`));
  const links = (card.prs ?? []).map((p) => {
    const pr = prs[p.n];
    const mergedAt = p.merged ?? pr?.mergedAt;
    const scale = pr ? `，+${pr.additions}/−${pr.deletions}，${pr.changedFiles} 个文件` : '';
    return mergedAt ? `PR #${p.n}（${mergedAt.slice(0, 10)} 合并${scale}）` : `PR #${p.n}（评审中${scale}）`;
  });
  if (links.length) lines.push('', `关联：${links.join('；')}${card.issues?.length ? ` · Issue ${card.issues.map((i) => `#${i}`).join(' / ')}` : ''}`);
  return lines.join('\n');
}

const taskId = (card) => id(`task:${card.key}`);

// ---------------------------------------------------------------- 固定文案
const POST_TITLE = 'SE2026 校园科研协作平台开发组';
const POST_CONTENT = '软件工程课程项目选题：《校园科研项目协作与成果管理平台》——面向本科生科研团队，把课题组、项目、任务、文献、会议、成果与沟通收进同一个系统，亮点是基于行为埋点的成员参与度画像。\n\n技术栈：Vue 3 + Element Plus + ECharts / NestJS 11 + Prisma 6 / MySQL 8，Docker 部署。协作方式：Feature Branch + Pull Request，组长统一审查合并，每周例会同步进度。\n\n拟招 3 名组员，一人一线、端到端负责（后端接口 + 前端页面 + 测试 + 文档）。';
const TEAM_DESCRIPTION = 'SE2026 软件工程课程项目组，开发「校园科研项目协作与成果管理平台」。四人一人一线、端到端负责；Feature Branch + PR 协作，组长统一审查合并。';
const PROJECT_NAME = '校园科研项目协作与成果管理平台';
const PROJECT_DESCRIPTION = '面向本科生科研团队的协作与成果管理平台（SE2026 软件工程课程项目）。以「协作工具底座 + 成员参与度可视化」为主轴：课题组、项目、任务、文献、会议、成果与沟通收进同一系统，并基于行为埋点生成成员参与度画像。技术栈 Vue 3 + Element Plus + ECharts / NestJS 11 + Prisma 6 / MySQL 8；四人一人一线、端到端负责，Feature Branch + PR 协作，组长统一审查合并。本条目即用平台自身记录本项目组的真实协作过程（自举验证）。';
const APPLY_NOTES = {
  'Zhang-Zhengyuan': '申请加入：负责参与度统计与画像可视化（D 组），后端接口 + 前端页面 + 验收脚本。',
  'hyrs-14-s': '申请加入：负责项目与任务（B 组）：项目里程碑、任务看板、任务评论与统一会话模型。',
  'Iclace': '申请加入：负责文献、会议、成果与消息（C 组）及文件上传底座。',
};

const MILESTONES = [
  ['第 1 周：协作规范与 NestJS 底座', '2026-10-18', '2026-10-15'],
  ['账号与课题组上线（A 线，tag v0.2）', '2026-11-01', '2026-10-29'],
  ['B / C / D 三线核心交付：任务、文献、会议、成果、参与度画像', '2026-11-21', '2026-11-16'],
  ['安全加固与前端补齐（SRS 应该层收尾）', '2026-11-21', '2026-11-21'],
  ['第二阶段：社区 / 沟通 / 会议效率 / 质量门禁（E·F·G·T 卡）', '2026-12-08', '2026-12-08'],
  ['演示基线 v1.1-demo 冻结与演示视频', '2026-12-13', '2026-12-13'],
  ['第三阶段功能交付：审批流、沟通重构、运维收口', '2026-12-15', '2026-12-15'],
  ['v1.2 最终交付（打 tag 发版）', '2026-12-24', null],
];

// 文档 → 文献（标题取自各文档一级标题；上传人与日期取该文件在 develop 上的首次提交）
const DOCS = [
  ['docs/01-接口规范.md', 'docs/01 接口规范', ['接口', '设计']], ['docs/02-数据字典.md', 'docs/02 数据字典', ['数据', '设计']],
  ['docs/03-贡献度口径说明.md', 'docs/03 贡献度（成员参与度）口径说明', ['口径', '设计']], ['docs/04-GitHub协作指南.md', 'docs/04 GitHub 协作指南', ['协作规范']],
  ['docs/05-后端选型对比.md', 'docs/05 后端选型对比：Spring Boot 3 ↔ NestJS', ['选型']], ['docs/06-环境终检报告.md', 'docs/06 环境终检报告', ['环境', '测试']],
  ['docs/07-上线运维手册.md', 'docs/07 上线运维手册', ['运维']], ['docs/08-后续推进计划.md', 'docs/08 后续推进计划', ['计划']],
  ['docs/09-任务分派与依赖顺序.md', 'docs/09 任务分派与依赖顺序', ['分工', '计划']], ['docs/README.md', 'docs/README 约定文档索引', ['协作规范']],
  ['docs/10-D组开发与验收记录.md', 'docs/10 D 组开发与验收记录', ['留痕', '线②']], ['docs/11-B线开发留痕.md', 'docs/11 B 线开发留痕（B-1 / B-2 / B-3 / B-补2）', ['留痕', '线③']],
  ['docs/12-新功能规划与四人分工.md', 'docs/12 新功能规划与四人分工（一人一线制）', ['计划', '分工']], ['docs/13-飞书对标分析.md', 'docs/13 飞书对标与第三阶段迭代规划', ['对标分析']],
  ['docs/14-测试计划与报告.md', 'docs/14 测试计划与报告（卡 T-3）', ['测试']], ['docs/15-线①开发留痕.md', 'docs/15 线①开发留痕（平台与质量线）', ['留痕', '线①']],
  ['docs/16-线③开发留痕.md', 'docs/16 线③开发留痕（E-3 / F-1 / T-1c / T-2）', ['留痕', '线③']], ['docs/17-线④F-2评审修复记录.md', 'docs/17 线④ F-2：PR #45 开发与复审修复记录', ['留痕', '线④']],
  ['docs/18-线②开发留痕.md', 'docs/18 线②开发留痕（社区线）', ['留痕', '线②']], ['docs/19-线④F-3开发留痕.md', 'docs/19 线④ F-3：我的待办·跨项目聚合视图', ['留痕', '线④']],
  ['docs/20-线④T-1b项目任务链集成测试.md', 'docs/20 线④ T-1b：项目与任务链真库集成测试', ['留痕', '线④', '测试']], ['docs/21-全量自测缺陷修复留痕.md', 'docs/21 全量自测缺陷修复留痕（2026-11-30）', ['留痕', '线①', '测试']],
  ['docs/22-线④D-1甘特图修复记录.md', 'docs/22 线④ D-1：甘特图区间显示修复', ['留痕', '线④']], ['docs/23-线②第三阶段开发留痕.md', 'docs/23 线②第三阶段开发留痕（科研流程线）', ['留痕', '线②']],
  ['docs/24-线④D-2参与度导出与周报.md', 'docs/24 线④ D-2：参与度 CSV 与本周周报', ['留痕', '线④']], ['docs/25-线④Issue87甘特图使用习惯跟进.md', 'docs/25 线④ Issue #87：甘特图使用习惯跟进', ['留痕', '线④']],
  ['docs/25-线④U-2视觉统一与深链精修.md', 'docs/25 线④ U-2：视觉统一、重点页面精修与文献深链', ['留痕', '线④']], ['docs/25-线④V-2任务多人负责人开发留痕.md', 'docs/25 线④ V-2：任务多人负责人', ['留痕', '线④']],
  ['docs/25-线④V-3会议提前结束与权限.md', 'docs/25 线④ V-3：会议提前结束与权限（Issue #94）', ['留痕', '线④']], ['docs/26-线④任务编辑状态修复.md', 'docs/26 任务编辑弹窗状态字段（Issue #120）', ['留痕', '线④']],
];
const docFirstCommit = () => Object.fromEntries(fs.readFileSync(path.join(HERE, 'gh-export/docs-first-commit.txt'), 'utf8').trim().split('\n').map((l) => { const [author, date, file] = l.split('|'); return [file, { author, date }]; }));

// ---------------------------------------------------------------- 各阶段
async function stageAccounts() {
  console.log('== 成员账号 ==');
  for (const [i, m] of MEMBERS.entries()) {
    const when = bj('2026-10-09', `09:${p2(i * 7)}`);
    await event(`register:${m.key}`, when, async () => {
      let fresh = false;
      try { await api('/auth/register', { body: { username: m.key, password: PASSWORD, nickname: m.name } }); fresh = true; } catch (e) { if (!/已存在/.test(e.message)) throw e; }
      const out = await api('/auth/login', { body: { username: m.key, password: PASSWORD } });
      state.tokens = { ...(state.tokens ?? {}), [m.key]: out.token };
      put(`user:${m.key}`, out.user.id);
      put(`uid:${m.key}`, out.user.publicUid);
      await api('/users/me', { method: 'PUT', token: out.token, body: { bio: m.bio } });
      // 账号是提前建好的（线上）：注册时间盖到这一天，时间线才接得上
      if (!fresh) sql(`UPDATE \`user\` SET \`created_at\` = '${fmt(when)}' WHERE \`id\` = ${out.user.id};`);
    });
  }
}

async function stageCommunity() {
  console.log('== 组队广场 → 课题组 ==');
  const W = 'ahawzlc';
  if (!id('post')) {
    const tags = await api('/community/tags', { token: tok(W) });
    const list = tags.list ?? tags.items ?? tags;
    const name = (n) => String(list.find((t) => t.name === n)?.id);
    const created = await api('/community/posts', { method: 'POST', token: tok(W), body: { title: POST_TITLE, content: POST_CONTENT, tagIds: [name('软件工程'), name('课程设计')].filter((x) => x && x !== 'undefined'), recruitTotal: 3 } });
    put('post', created.id);
    stamp(new Date(Math.floor((Date.now() - 5000) / 1000) * 1000 - 1000), bj('2026-10-09', '12:00'));
    state.done['community:post'] = true; save();
  }
  for (const [i, m] of MEMBERS.slice(1).entries()) {
    await event(`apply:${m.key}`, bj('2026-10-09', `${14 + i}:${p2(i * 11)}`), async () => {
      try { await api(`/community/posts/${id('post')}/apply`, { token: tok(m.login), body: { note: APPLY_NOTES[m.login] } }); } catch (e) { if (!/409|已申请|已存在/.test(e.message)) throw e; }
    });
  }
  for (const m of MEMBERS.slice(1)) {
    await event(`approve:${m.key}`, bj('2026-10-10', '10:30'), async () => {
      const out = await api(`/community/posts/${id('post')}/applications`, { token: tok(W) });
      const app = (out.list ?? out).find((a) => a.status === 'pending' && String(a.applicant?.id ?? a.userId) === String(uid(m.login)));
      if (app) await api(`/community/applications/${app.id}/approve`, { method: 'POST', token: tok(W) });
      const mine = await api('/teams/my', { token: tok(W) });
      const team = (mine.list ?? mine).find((t) => t.role === 'owner');
      if (!team) throw new Error('帖子通过申请后没有自动建组');
      put('team', team.id);
      sql(`UPDATE \`team\` SET \`description\` = '${TEAM_DESCRIPTION.replace(/'/g, "''")}' WHERE \`id\` = ${team.id};`);
    });
  }
  await event('role:admin', bj('2026-10-10', '11:00'), async () => {
    await api(`/teams/${id('team')}/members/${uid('Zhang-Zhengyuan')}/role`, { method: 'PUT', token: tok(W), body: { role: 'admin' } });
  });
  // 2026-12-18 起：组长之外三人都是管理员
  for (const m of ['hyrs-14-s', 'Iclace']) {
    await event(`role:admin:${m}`, bj('2026-10-10', '11:00'), async () => {
      await api(`/teams/${id('team')}/members/${uid(m)}/role`, { method: 'PUT', token: tok(W), body: { role: 'admin' } });
    }, { quiet: true });
  }

  console.log('== 好友关系 ==');
  const PAIRS = [[W, 'Zhang-Zhengyuan'], [W, 'hyrs-14-s'], [W, 'Iclace'], ['Zhang-Zhengyuan', 'hyrs-14-s'], ['Zhang-Zhengyuan', 'Iclace'], ['hyrs-14-s', 'Iclace']];
  for (const [i, [a, b]] of PAIRS.entries()) {
    await event(`friend:${a}:${b}`, bj('2026-10-10', `${15 + i}:${p2(i * 6)}`), async () => {
      let req;
      try { req = await api('/friends/requests', { token: tok(a), body: { uid: id(`uid:${byLogin[b].key}`) } }); } catch (e) { if (!/已|409|400/.test(e.message)) throw e; }
      const inbox = await api('/friends/requests', { token: tok(b) });
      const pending = (inbox.incoming ?? []).find((r) => String(r.id) === String(uid(a)));
      if (pending) await api(`/friends/requests/${pending.requestId}/accept`, { method: 'POST', token: tok(b) });
    });
  }
}

async function stageProject() {
  console.log('== 项目立项（审批） ==');
  const W = 'ahawzlc', Z = 'Zhang-Zhengyuan';
  if (!id('project')) {
    const p = await api('/projects', { method: 'POST', token: tok(W), body: { teamId: id('team'), name: PROJECT_NAME, status: 'active', startDate: '2026-10-13', endDate: '2026-12-24', description: PROJECT_DESCRIPTION, submitApproval: true, approverId: uid(Z) } });
    put('project', p.id);
    stamp(new Date(Math.floor((Date.now() - 5000) / 1000) * 1000 - 1000), bj('2026-10-13', '10:00'));
    state.done['project:create'] = true; save();
  }
  await event('project:approve', bj('2026-10-13', '20:30'), async () => {
    const out = await api('/approvals?box=inbox', { token: tok(Z) });
    const a = (out.list ?? out).find((r) => r.type === 'project_founding' && String(r.ref?.id ?? r.refId) === String(id('project')));
    if (a && a.status === 'pending') await api(`/approvals/${a.id}/decide`, { method: 'PUT', token: tok(Z), body: { decision: 'approved', comment: '同意立项。计划书与实现方案已阅，按 A / B / C / D 四条纵向切片推进，关键路径 A-1 → A-2 → B-1 → B-2 → B-3 → D-1 → D-2。' } });
  });
  await event('project:members', bj('2026-10-14', '09:30'), async () => {
    for (const m of MEMBERS.slice(1)) {
      try { await api(`/projects/${id('project')}/members`, { method: 'POST', token: tok(W), body: { userId: uid(m.login) } }); } catch (e) { if (!/409|已是/.test(e.message)) throw e; }
    }
    const c = await api('/conversations/group', { method: 'POST', token: tok(W), body: { projectId: id('project') } });
    put('group', c.id);
  });

  console.log('== 里程碑 ==');
  await event('milestones:create', bj('2026-10-14', '10:00'), async () => {
    for (const [name, due] of MILESTONES) {
      const m = await api('/milestones', { method: 'POST', token: tok(W), body: { projectId: id('project'), name, dueDate: due } });
      put(`ms:${name}`, m.id);
    }
  }, { quiet: true });
  for (const [name, , done] of MILESTONES) {
    if (!done) continue;
    await event(`milestone:done:${name}`, bj(done, '21:00'), async () => {
      await api(`/milestones/${id(`ms:${name}`)}`, { method: 'PUT', token: tok(W), body: { status: 'done' } });
    });
  }
}

async function stageTasks(cards) {
  console.log(`== 任务卡 ${cards.length} 张 ==`);
  const W = 'ahawzlc';
  const byStart = Map.groupBy(cards, (c) => c.start);
  for (const [start, list] of [...byStart].sort()) {
    await event(`tasks:create:${start}`, bj(start, '09:30'), async () => {
      for (const card of list) {
        const t = await api('/tasks', { method: 'POST', token: tok(W), body: { projectId: id('project'), title: taskTitle(card), description: taskDescription(card), assigneeIds: [uid(card.owner)], priority: PRIO[card.priority] ?? 'medium', dueDate: card.due || null } });
        put(`task:${card.key}`, t.id);
      }
    }, { quiet: true });
  }
  const byDone = Map.groupBy(cards.filter((c) => c.finish), (c) => `${c.owner}|${c.finish}`);
  for (const [key, list] of [...byDone].sort()) {
    const [owner, finish] = key.split('|');
    await event(`tasks:done:${key}`, bj(finish, '20:00'), async () => {
      for (const card of list) await api(`/tasks/${taskId(card)}/status`, { method: 'PUT', token: tok(owner), body: { status: 'done' } });
    }, { quiet: true });
  }
  console.log(`  + 建卡 ${cards.length} 张，完成 ${cards.filter((c) => c.finish).length} 张`);
}

async function stageComments(cards) {
  console.log('== 审查意见 → 任务评论 ==');
  let n = 0;
  for (const card of cards) {
    for (const [i, r] of (card.reviews ?? []).entries()) {
      const resolved = resolveLogin(r.author);
      const author = Object.hasOwn(byLogin, resolved) ? resolved : card.owner;
      const when = r.date && !Number.isNaN(new Date(r.date).getTime()) ? new Date(r.date) : bj(card.finish ?? card.start, '15:00');
      await event(`comment:${card.key}:${i}`, when, async () => {
        const stateLabel = r.state === 'APPROVED' ? ' · 通过' : r.state === 'CHANGES_REQUESTED' ? ' · 要求修改' : '';
        const label = author === card.owner ? `回复（PR #${r.pr}）` : `审查意见（PR #${r.pr}${stateLabel}）`;
        const content = `${label}\n\n${String(r.quote ?? '').trim()}`.slice(0, 1900);
        await api(`/tasks/${taskId(card)}/comments`, { method: 'POST', token: tok(author), body: { content } });
      }, { quiet: true });
      n++;
    }
    // 卡片上的非审查类评论：GitHub issue 评论 / 开放 PR 提审说明 / 无 GitHub 记录的进度同步（simulated）
    for (const [i, r] of (card.notes ?? []).entries()) {
      const resolved = resolveLogin(r.author);
      const author = Object.hasOwn(byLogin, resolved) ? resolved : card.owner;
      const when = r.date && !Number.isNaN(new Date(r.date).getTime()) ? new Date(r.date) : bj(card.start, '18:00');
      await event(`note:${card.key}:${i}`, when, async () => {
        const label = r.pr ? `提审 PR #${r.pr}（评审中）` : r.n ? `Issue 评论（#${r.n}）` : '进度同步';
        const content = `${label}\n\n${String(r.quote ?? '').trim()}`.slice(0, 1900);
        await api(`/tasks/${taskId(card)}/comments`, { method: 'POST', token: tok(author), body: { content } });
      }, { quiet: true });
      n++;
    }
  }
  console.log(`  + 评论 ${n} 条`);
}

/** 任务转「进行中」（GitHub 无记录、按分支真实状态补记的卡） */
async function stageDoing(cards) {
  const doing = cards.filter((c) => c.status === 'doing' && c.doingAt);
  for (const card of doing) {
    await event(`task:doing:${card.key}`, new Date(card.doingAt), async () => {
      await api(`/tasks/${taskId(card)}/status`, { method: 'PUT', token: tok(card.owner), body: { status: 'doing' } });
    });
  }
  if (doing.length) console.log(`  + 转进行中 ${doing.length} 张`);
}

async function stageLiterature() {
  console.log('== 项目文档 → 文献 ==');
  const first = docFirstCommit();
  const rows = DOCS.map(([file, title, tags]) => ({ file, title, tags, ...(first[file] ?? { author: 'ahawzlc', date: '2026-10-14' }) }));
  const byGroup = Map.groupBy(rows, (d) => `${d.author}|${d.date}`);
  for (const [key, list] of [...byGroup].sort()) {
    const [author, date] = key.split('|');
    const login = resolveLogin(author);
    await event(`lit:${key}`, bj(date, '11:00'), async () => {
      for (const d of list) {
        const lit = await api('/literatures', { method: 'POST', token: tok(login), body: { teamId: id('team'), projectId: id('project'), title: d.title, sourceUrl: `https://github.com/${REPO}/blob/develop/${encodeURI(d.file)}`, tags: d.tags } });
        put(`lit:${d.file}`, lit.id);
      }
    }, { quiet: true });
  }
  // 组长逐份审阅合并了其他成员的文档 PR：记为已读
  const reads = Map.groupBy(rows.filter((d) => !['ahawzlc'].includes(d.author)), (d) => d.date);
  let n = 0;
  for (const [date, list] of [...reads].sort()) {
    await event(`litread:${date}`, bj(date, '21:00'), async () => {
      for (const d of list) await api(`/literatures/${id(`lit:${d.file}`)}/read-status`, { method: 'PUT', token: tok('ahawzlc'), body: { readStatus: 'read' } });
    }, { quiet: true });
    n += list.length;
  }
  console.log(`  + 文档 ${rows.length} 份，已读 ${n} 份`);
}

const MEETINGS = [
  {
    key: 'm1', title: '阶段推进会议：功能扩展、模块分工与协作规范', held: '2026-11-21 20:00', place: '线上会议 · 全体 4 人 · 约 14 分钟', file: '会议记录_2026_1121.md',
    todos: (t) => [['线①', ['T-0', 'G-0', 'G-1', 'T-1a', 'T-3']], ['线②', ['E-1', 'E-2']], ['线③', ['E-3', 'F-1', 'T-1c', 'T-2']], ['线④', ['F-2', 'F-3', 'G-2', 'T-1b']]].flatMap(([line, ids]) => ids.map((x) => t(2, x) ? `- [x]（#${t(2, x)}）${line} ${x}` : null)).filter(Boolean),
    head: ['## 会议结论', '- 确认四条工作线：平台与质量保障、社区与组队、用户沟通、线上会议与效率，三条业务线由组员各领一条，负责人承担测试与质量保障。', '- 保留 Feature Branch + Pull Request 协作；Issue 不作强制前置，计划启用 GitHub Projects；由项目负责人统一负责 PR 审核、功能复核与合并。', '- 一周一个迭代：下次例会前形成可展示、可测试的阶段性成果；主要功能基本可用后，用平台自身组织项目组的实际协作（自举验证）。', '- 隐私原则：个人画像、能力评估等信息默认不公开，由用户自主决定是否公开。'],
    agenda: ['议题 1：明确下一阶段功能扩展范围及模块划分。', '议题 2：完成各功能模块的开发任务认领，建立并行开发机制。', '议题 3：统一 Git 分支管理、Pull Request 审查及测试规范。', '议题 4：确定下一阶段开发目标、例会机制和项目实际使用验证计划。', '风险事项：实时语音通话（延迟、部署复杂度）列为探索项，优先实现语音消息；并行开发的接口冲突靠分支隔离、PR 审核与集成测试控制。'],
  },
  {
    key: 'm2', title: '迭代推进会：小助教反馈处理与全员联调安排', held: '2026-12-02 21:30', place: '线上会议 · 全体 4 人', file: '会议记录_20261201.md',
    todos: (t) => [['线①', ['O-1/2/3', 'T-4']], ['线④', ['D-1', 'V-2', 'V-3', 'D-2a', 'U-2']], ['线③', ['M-1+', 'W-2']]].flatMap(([line, ids]) => ids.map((x) => t(3, x) ? `- [x]（#${t(3, x)}）${line} ${x}` : null)).filter(Boolean),
    head: ['## 小助教四项反馈的处理', '- 课前流程「审批」环节：不做——面向普通学生的系统若引入审批需新增导师角色与权限体系。', '- 会议「会后总结 / 沉淀」：保留方向，由会议模块负责人对接确认形式后落地。', '- 甘特图可视化不足：重新启用并完善，把已有排期数据转成起止时间条形图。', '- 系统运维与容量：满足几十人规模正常使用即可，不追求极限并发。', '## 冲刺策略', '- 不盲目铺开新需求，优先保障已有功能完成合并与可用性测试；发出 4 个测试账号，全员真实业务流交叉联调，群里即时报缺陷、对应负责人认领修复。'],
    agenda: ['议题 1：小助教四项反馈的处理决策。', '议题 2：语音通话与看板新卡片的优先级取舍。', '议题 3：全员交叉联调测试安排（周四检查前）。'],
  },
];

async function stageMeetings(cards) {
  console.log('== 会议 ==');
  const W = 'ahawzlc';
  const find = (phase, cid) => cards.find((c) => c.phase === phase && c.id.replace(/^\[|\]$/g, '') === cid);
  const t = (phase, cid) => { const c = find(phase, cid); return c ? taskId(c) : null; };
  for (const m of MEETINGS) {
    const record = fs.readFileSync(fs.existsSync(path.join(HERE, 'meetings', m.file)) ? path.join(HERE, 'meetings', m.file) : path.join(HERE, '..', m.file), 'utf8');
    await event(`meeting:${m.key}`, bj(...m.held.split(' ')), async () => {
      const created = await api('/meetings', { method: 'POST', token: tok(W), body: { projectId: id('project'), title: m.title, heldAt: m.held.replace(' ', 'T').length ? `${m.held}:00` : '', location: m.place, content: record.slice(0, 19000), attendeeIds: MEMBERS.map((x) => uid(x.login)) } });
      put(`meeting:${m.key}`, created.id);
      const minutes = [...m.head, '', '## 待办（已转任务）', ...m.todos(t)].join('\n');
      await api(`/meetings/${created.id}/minutes`, { method: 'PUT', token: tok(W), body: { minutes } });
      sql(`UPDATE \`meeting\` SET \`held_at\` = '${fmt(bj(...m.held.split(' ')))}' WHERE \`id\` = ${created.id};`);
    });
    await event(`meeting:talk:${m.key}`, bj(...m.held.split(' '), m.key === 'm1' ? '20:02' : '21:32'), async () => {
      const mid = id(`meeting:${m.key}`);
      let convId = id(`meetingtalk:${m.key}`);
      if (!convId) { try { const c = await api('/conversations/meeting', { method: 'POST', token: tok(W), body: { meetingId: mid } }); convId = put(`meetingtalk:${m.key}`, c.id); } catch (e) { if (!/409|已存在/.test(e.message)) throw e; const list = await api(`/conversations?type=meeting&page=1&size=50`, { token: tok(W) }); const hit = (list.list ?? []).find((c) => String(c.refId ?? c.ref?.id) === String(mid)); if (!hit) throw e; convId = put(`meetingtalk:${m.key}`, hit.id); } }
      // 历史会议的讨论区是只读的：先把召开时间挪到「进行中」，发完言再挪回真实时间
      sql(`UPDATE \`meeting\` SET \`held_at\` = NOW() - INTERVAL 10 MINUTE WHERE \`id\` = ${mid};`);
      try {
        for (const line of m.agenda) await api(`/conversations/${convId}/messages`, { method: 'POST', token: tok(W), body: { content: line } });
      } finally {
        sql(`UPDATE \`meeting\` SET \`held_at\` = '${fmt(bj(...m.held.split(' ')))}' WHERE \`id\` = ${mid};`);
      }
      // 讨论区会话及其成员行按会议时间盖回（上一次运行中断时可能已建好而没盖到）
      const s = fmt(bj(...m.held.split(' ')));
      sql(`UPDATE \`conversation\` SET \`created_at\` = '${s}', \`updated_at\` = '${s}' WHERE \`id\` = ${convId}; UPDATE \`conversation_member\` SET \`created_at\` = '${s}', \`updated_at\` = '${s}', \`last_read_at\` = '${s}' WHERE \`conversation_id\` = ${convId};`);
    });
  }
}

const ACHIEVEMENTS = [
  { key: 'plan', date: '2026-10-13', by: 'ahawzlc', approver: 'Zhang-Zhengyuan', type: 'other', title: '项目计划书与实现方案（2026-10-13）', desc: '《校园科研项目协作与成果管理平台项目计划书》与《实现方案》：确定「协作工具底座 + 成员参与度可视化」的主轴、功能需求与 8 周推进计划。', members: [['ahawzlc', '编写计划书与实现方案']], say: '同意。' },
  { key: 'v02', date: '2026-10-29', by: 'ahawzlc', approver: 'Zhang-Zhengyuan', type: 'software', title: '校园科研协作平台 v0.2：注册登录与课题组角色', desc: '第 2 周验收 tag v0.2（2026-10-29）：PR #3 注册 / 登录 / 当前用户接口，PR #4 课题组创建入组与角色管理，线上走通「注册 → 登录 → 建组 → 入组」。', members: [['ahawzlc', 'A-1 认证、A-2 课题组与角色']], say: '同意。' },
  { key: 'bc', date: '2026-11-11', by: 'Iclace', approver: 'ahawzlc', type: 'software', title: 'B / C 线核心模块：任务看板、文献、会议、成果与消息', desc: '阶段一 B、C 两组交付：PR #10 项目与里程碑、#11 任务看板、#12 任务评论与统一会话模型、#5 文件上传、#17 文献管理、#18 会议记录、#20 成果登记、#21 协作消息。', members: [['hyrs-14-s', 'B-1 / B-2 / B-3：项目里程碑、任务看板、任务评论'], ['Iclace', 'C-4 / C-1 / C-2 / C-3 / C-5：上传、文献、会议、成果、消息']] },
  { key: 'd', date: '2026-11-16', by: 'Zhang-Zhengyuan', approver: 'ahawzlc', type: 'software', title: '成员参与度画像：统计接口与可视化（D-1 / D-2）', desc: 'PR #9 参与度统计接口（六维归一化、综合参与指数、周趋势、明细下钻）与 PR #24 画像页（雷达图、成员分布、周趋势），并完成与 A / B / C 真实埋点的跨模块验收。', members: [['Zhang-Zhengyuan', 'D-1 统计接口、D-2 画像可视化与跨模块验收脚本']] },
  { key: 'test', date: '2026-11-21', by: 'ahawzlc', approver: 'Zhang-Zhengyuan', type: 'other', title: '测试与质量体系：CI 双门禁、真库集成测试、通知中心与测试报告', desc: '线① T-0 / G-0 / G-1 / T-1a / T-3：PR #36 测试进 CI（PR 与部署双门禁）、#37 社区与通知表结构、#38 通知中心、#40 认证链真库集成测试、#39 测试计划与报告模板。', members: [['ahawzlc', 'T-0 / G-0 / G-1 / T-1a / T-3']], say: '同意。' },
  { key: 'community', date: '2026-11-25', by: 'Zhang-Zhengyuan', approver: 'ahawzlc', type: 'software', title: '组队广场：社区帖子、标签筛选与组队申请闭环（线② E-1 / E-2）', desc: 'PR #46（+7521 / −56，47 个文件）：发帖、标签多选与关键词筛选、申请加入、发帖人审批，通过即自动建组入组，并发防超招用条件更新并经变异验证。', members: [['Zhang-Zhengyuan', 'E-1 社区帖子 + 标签、E-2 组队申请闭环']] },
  { key: 'meeting', date: '2026-11-27', by: 'Iclace', approver: 'ahawzlc', type: 'software', title: '会议效率：会议状态、月历视图、会前提醒与我的待办（线④ F-2 / F-3）', desc: 'PR #45 会议四态生命周期、月历视图与会前提醒（平台第一条主动推送）；PR #49 跨项目「我的待办」聚合视图。', members: [['Iclace', 'F-2 会议状态 / 月历 / 提醒，F-3 我的待办']] },
  { key: 'im', date: '2026-11-30', by: 'hyrs-14-s', approver: 'ahawzlc', type: 'software', title: '沟通线：个人主页、好友私信与会议讨论区（线③ E-3 / F-1）', desc: 'PR #44 个人主页 + 好友关系 + 私信入口；PR #51 会议文字讨论区、沟通链真库集成测试与前端测试基线。', members: [['hyrs-14-s', 'E-3 个人主页与好友，F-1 会议讨论区，T-1c / T-2 测试基线']] },
  { key: 'approval', date: '2026-12-07', by: 'Zhang-Zhengyuan', approver: 'ahawzlc', type: 'software', title: '科研流程线：项目立项与成果上报审批流（A-1 ～ A-4）', desc: 'PR #90 统一表结构与审批底座、#99 项目立项审批、#100 成果上报审批与参与度口径联动、#104 审批中心页面与深链定位。', members: [['Zhang-Zhengyuan', 'A-1 / A-2 / A-3 / A-4 审批流全链路']] },
  { key: 'aim', date: '2026-12-08', by: 'hyrs-14-s', approver: 'ahawzlc', type: 'software', title: '会议纪要 AI 总结、沟通引用与 WebSocket 实时消息（线③ 第三阶段 5 卡）', desc: 'PR #91（+6603 / −131，54 个文件）：私信独立 IM 布局、会议纪要 AI 自动总结与待办转任务、项目 / 成果 / 文献引用卡片、会议未读角标、前端 WebSocket。', members: [['hyrs-14-s', 'C-1 / M-1+ / C-2 / M-2 / W-2']] },
  { key: 'demo', date: '2026-12-13', by: 'Zhang-Zhengyuan', approver: 'ahawzlc', type: 'other', title: '演示基线 v1.1-demo 与平台演示视频', desc: '2026-12-10 打 tag v1.1-demo 冻结演示基线；以该基线录制平台演示视频（1920×1080 @30fps，3 分 34 秒，四幕「相遇 → 协作 → 沉淀 → 联结」，覆盖全部侧边栏页面），12-12 交付、12-13 修订。', members: [['Zhang-Zhengyuan', '演示脚本、演示数据与视频制作'], ['ahawzlc', '演示基线冻结、部署与冒烟把关'], ['hyrs-14-s', 'IM、会议讨论区与 AI 纪要（视频协作幕）'], ['Iclace', '视觉统一与任务多负责人（#111 / #113 计入基线）']] },
  { key: 'ops', date: '2026-12-04', by: 'ahawzlc', approver: 'Zhang-Zhengyuan', type: 'other', title: '运维三卡：监控告警、备份恢复演练与 HTTPS 安全响应头', desc: '线① O-1 / O-2 / O-3（Issue #59）：PR #56 服务器监控告警、#57 备份恢复演练脚本、#58 Nginx 安全响应头与 HTTPS 决策，均在服务器侧实测留痕。', members: [['ahawzlc', 'O-1 / O-2 / O-3 运维三卡']], say: '同意。' },
  { key: 'p4profile133', date: '2026-12-17', by: 'ahawzlc', approver: 'Zhang-Zhengyuan', type: 'software', title: '组队申请审批可点开申请人个人主页（Issue #133 · PR #134）', desc: '第四阶段成对卡之一（与 #132 配套）：PR #134（+152/−1，3 个文件）纯前端实现申请管理列表「申请人」列头像+昵称可点击跳转 /profile/:applicantId（照抄 FriendsView openProfile 既有范式，hover / 键盘聚焦反馈、id 缺失防御性不跳转），可见性由既有后端守卫决定不绕过 #132 语义；新增组件用例 4 例（全仓 Vitest 152/152），docs/14 登记用例。', members: [['ahawzlc', '#133 申请入口（纯前端，后端 / schema 零改动）']], say: '已核对 PR #134 已合并 develop 并部署上线、Issue #133 已关单，组件用例与 docs/14 留痕齐全，同意上报。' },
  { key: 'p4profile132', date: '2026-12-17', by: 'ahawzlc', approver: 'Zhang-Zhengyuan', type: 'software', title: '个人主页板块级展示开关与课题组 / 成果 / 参与足迹板块（Issue #132 · PR #135）', desc: '第四阶段成对卡之一：PR #135（+1798/−38，17 个文件）在个人主页新增「加入的课题组 / 取得的成果 / 参与足迹」三板块，板块开关叠在 profile_visibility 档位之上（on 时陌生人/limited 视角也可见，off 仅本人可见）；user 表三步走加 profile_show_teams / profile_show_achievements / profile_show_stats 三列，增量迁移 20261217-01 按先迁移后合并执行并复核（12→15 列、FK 47 不变）；新端点 GET /users/{id}/profile-sections 按档位判定后裁剪；参与足迹为 activity_log 跨组原始计数轻量版（不打分不排序，docs/13:9 免责口径）。后端单测 +7（全仓 480/480）、e2e 79/79、真库集成 5 例、前端 4 例（全仓 Vitest 152/152）。', members: [['ahawzlc', '#132 三板块与三开关（迁移 20261217-01 先迁移后合并）']], say: '已核对 PR #135 已合并 develop 并部署上线、迁移 20261217-01 先迁移后合并且复核通过、Issue #132 已关单，测试与留痕齐全，同意上报。' },
];

async function stageAchievements() {
  console.log('== 成果与上报审批 ==');
  for (const a of [...ACHIEVEMENTS].sort((x, y) => x.date.localeCompare(y.date))) {
    await event(`ach:${a.key}`, bj(a.date, '16:00'), async () => {
      const created = await api('/achievements', { method: 'POST', token: tok(a.by), body: { projectId: id('project'), type: a.type, title: a.title, description: a.desc, members: a.members.map(([login, note]) => ({ userId: uid(login), contributionNote: note })), submitApproval: true, approverId: uid(a.approver) } });
      put(`ach:${a.key}`, created.id);
    }, { quiet: true });
    await event(`ach:decide:${a.key}`, bj(a.date, '18:30'), async () => {
      const out = await api('/approvals?box=inbox', { token: tok(a.approver) });
      const row = (out.list ?? out).find((r) => r.type === 'achievement_report' && String(r.ref?.id ?? r.refId) === String(id(`ach:${a.key}`)));
      if (row && row.status === 'pending') await api(`/approvals/${row.id}/decide`, { method: 'PUT', token: tok(a.approver), body: { decision: 'approved', comment: a.say ?? '已核对对应 PR 均已审查合并，同意上报。' } });
    }, { quiet: true });
  }
  console.log(`  + 成果 ${ACHIEVEMENTS.length} 项，均已通过上报审批`);
}

const GROUP_MSGS = [
  ['2026-10-14 10:30', 'ahawzlc', '仓库建立：第 1 周协作规范与 GitHub 操作手册（PR #1）、NestJS 底座与上手文档（PR #2）已合入 develop。分支模型：feature 分支开发 → 提交 PR → 组长审查 → 合并，不直接改主分支。'],
  ['2026-10-29 21:00', 'ahawzlc', 'A-1 注册登录、A-2 课题组与角色已合入（PR #3、#4），打 tag v0.2，线上走通「注册 → 登录 → 建组 → 入组」。'],
  ['2026-11-16 21:00', 'Zhang-Zhengyuan', 'B / C / D 三线核心交付合入：任务看板与评论、文献 / 会议 / 成果 / 消息、参与度统计与画像（PR #9、#24）。参与度口径见 docs/03，仅作过程可视化参考。'],
  ['2026-11-20 21:30', 'ahawzlc', '新功能规划定稿（docs/12 v2）：分工改为一人一线纵向制——线① 平台与质量、线② 社区、线③ 沟通、线④ 会议与效率，跨线依赖只保留 G-0 表结构与通知 push 接口两处 W1 冻结接缝（PR #35）。'],
  ['2026-12-03 21:00', 'ahawzlc', '第三阶段与验收整改启动：Issue #59 – #77 已建卡并挂到里程碑 v1.2（12-24），12-18 功能冻结。表结构补丁（task_assignee、会议结束与创建人列）随 PR #98 先行合入。'],
  ['2026-12-10 23:30', 'ahawzlc', '已打 tag v1.1-demo 作为演示基线（含 U-2 视觉统一 #111、任务多负责人 #113），用于录制演示视频。'],
  ['2026-12-17 11:50', 'ahawzlc', '第四阶段规划 7 项已建档为 Issue #127–#133：本轮优先 #129 前端层级梳理与优化（线② 张正远，※）；#127 私信引用下钻任务、#131 个人画像与参与度时间线归线③ 黄松林；#128 文献按项目分类归线④ 刘子铭；#130 项目审批流程 bug 待补复现（线② 张正远）；#132 / #133 个人主页板块级展示开关与申请审批看申请人主页归线①（我）。'],
  ['2026-12-17 13:55', 'ahawzlc', '个人主页可见性成对卡已交付：PR #134（#133 申请审批可点开申请人主页）、PR #135（#132 板块级展示开关与课题组 / 成果 / 参与足迹板块，迁移 20261217-01 先迁移后合并）合并 develop 并部署上线，两张 Issue 关单；#128 的 PR #136 已提审，其余四卡按排期推进。'],
];

async function stageDiscussion(today) {
  console.log('== 项目讨论区 ==');
  await event('group:ensure', bj('2026-10-14', '10:00'), async () => {
    if (id('group')) return;
    const list = await api(`/conversations?type=group&teamId=${id('team')}&page=1&size=50`, { token: tok('ahawzlc') });
    const hit = (list.list ?? []).find((c) => String(c.refId ?? c.ref?.id) === String(id('project')));
    put('group', hit ? hit.id : (await api('/conversations/group', { method: 'POST', token: tok('ahawzlc'), body: { projectId: id('project') } })).id);
  });
  // 讨论区成员是在各自首次进入时登记的：发言前先以发言人身份「进入」一次
  const say = async (who, text) => {
    await api('/conversations/group', { method: 'POST', token: tok(who), body: { projectId: id('project') } });
    await api(`/conversations/${id('group')}/messages`, { method: 'POST', token: tok(who), body: { content: text } });
  };
  for (const [i, [when, who, text]] of GROUP_MSGS.entries()) {
    await event(`groupmsg:${i}`, bj(...when.split(' ')), () => say(who, text));
  }
  // 自举：正在进行中的事，按今天记
  await event('dogfooding:task', new Date(Date.now() - 30 * 60_000), async () => {
    const t = await api('/tasks', { method: 'POST', token: tok('Zhang-Zhengyuan'), body: { projectId: id('project'), title: '自举验证：用平台记录本项目组的协作全流程（Dogfooding）', status: 'doing', priority: 'high', dueDate: today, assigneeIds: [uid('Zhang-Zhengyuan')], description: '阶段三 · v1.2 验收整改 · 负责人 张正远\n\n按 2026-11-21 会议决议启动自举验证：四名成员各自创建平台账号，经组队广场建组，把本项目从立项、任务卡、PR 审查、会议到成果上报的全过程录入平台，用真实业务流检验跨模块流程，作为可展示的样例。' } });
    put('task:dogfooding', t.id);
    await say('Zhang-Zhengyuan', '自举验证启动：本项目在平台内的过程数据已按 GitHub 记录回填（任务卡对应 PR 与审查意见，日期取自真实合并时间）。');
  });
}

async function status() {
  const T = id('team');
  const rows = sql(`SELECT '成员', COUNT(*) FROM team_member WHERE team_id=${T} AND deleted=0 UNION ALL SELECT '项目', COUNT(*) FROM project WHERE team_id=${T} AND deleted=0 UNION ALL SELECT '里程碑', COUNT(*) FROM milestone WHERE project_id=${id('project')} AND deleted=0 UNION ALL SELECT '任务', COUNT(*) FROM task WHERE project_id=${id('project')} AND deleted=0 UNION ALL SELECT '任务评论', COUNT(*) FROM message WHERE deleted=0 AND conversation_id IN (SELECT id FROM conversation WHERE type='comment' AND ref_id IN (SELECT id FROM task WHERE project_id=${id('project')})) UNION ALL SELECT '文献', COUNT(*) FROM literature WHERE team_id=${T} AND deleted=0 UNION ALL SELECT '会议', COUNT(*) FROM meeting WHERE project_id=${id('project')} AND deleted=0 UNION ALL SELECT '成果', COUNT(*) FROM achievement WHERE project_id=${id('project')} AND deleted=0 UNION ALL SELECT '审批单', COUNT(*) FROM approval WHERE team_id=${T} AND deleted=0 UNION ALL SELECT '行为流水', COUNT(*) FROM activity_log WHERE team_id=${T};`);
  console.log('== 平台内本课题组 ==');
  for (const [k, v] of rows) console.log(`  ${k}: ${v}`);
  const stats = await api(`/stats/contribution?teamId=${T}`, { token: tok('ahawzlc') });
  console.log('  参与度：', JSON.stringify(stats, null, 0).slice(0, 900));
}

// ---------------------------------------------------------------- 入口
/** 校验已有令牌；失效的（换了部署 / 密钥轮换）重新登录。后端限流约每账号一分钟一次，命中就等 65 秒重试一次 */
async function ensureTokens() {
  state.tokens = state.tokens ?? {};
  for (const m of MEMBERS) {
    let ok = false;
    if (state.tokens[m.key]) { try { await api('/users/me', { token: state.tokens[m.key] }); ok = true; } catch { /* 失效，走重登 */ } }
    if (ok) continue;
    const login = async () => (await api('/auth/login', { body: { username: m.key, password: PASSWORD } })).token;
    try {
      state.tokens[m.key] = await login();
      if (!state.done[`register:${m.key}`]) console.log(`  · 登录 ${m.key}`);
    } catch (e) {
      if (!/尝试过于频繁|频繁/.test(e.message)) throw e;
      console.log(`  · ${m.key} 登录被限流，等 65 秒后重试`);
      await new Promise((r) => setTimeout(r, 65_000));
      state.tokens[m.key] = await login();
    }
  }
  save();
}

async function main() {
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  await api('/health');
  if (!state.tokens || MEMBERS.some((m) => !state.tokens[m.key])) {
    state.tokens = state.tokens ?? {};
    for (const m of MEMBERS) {
      try { state.tokens[m.key] = (await api('/auth/login', { body: { username: m.key, password: PASSWORD } })).token; } catch { /* 尚未注册 */ }
    }
  }
  await ensureTokens();
  await stageAccounts();
  await stageCommunity();
  await stageProject();
  const cards = [...loadCards(), {
    key: '3|demo-video', phase: 3, id: 'Demo', line: '线②', owner: 'Zhang-Zhengyuan', title: '平台演示视频（v1.1-demo 基线）', status: 'done', priority: null, start: '2026-12-11', due: null, finish: '2026-12-13',
    summary: '以 v1.1-demo 冻结基线录制平台演示视频：四幕「相遇 → 协作 → 沉淀 → 联结」，1920×1080 @30fps，3 分 34 秒，覆盖全部侧边栏页面；12-12 交付、12-13 修订鼠标指针与点击音效。',
    details: [], prs: [], issues: [], reviews: [],
  }].sort((a, b) => a.order - b.order);
  await stageTasks(cards);
  await stageDoing(cards);
  await stageComments(cards);
  await stageLiterature();
  await stageMeetings(cards);
  await stageAchievements();
  await stageDiscussion(today);
  await status();
}

if (process.argv[2] === 'status') {
  await status();
} else {
  main().catch((e) => { console.error('失败：', e.message); process.exit(1); });
}
