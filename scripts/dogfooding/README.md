# SE2026 自举数据 · 服务器执行包

把「SE2026 校园科研协作平台开发组」在平台里的全过程数据录到线上：四个账号、课题组、项目、里程碑、80 张任务卡与评论、30 份文档文献、2 次会议、14 项成果与审批、讨论区消息。

四个账号已在线上建好：`wangzelong` / `zhangzhengyuan` / `huangsonglin` / `liuziming`。

> **2026-12-19 状态**：已在生产执行完毕（课题组 id=19，录入前备份 `se2026-20261219-160814.sql.gz`）。执行包已收录进仓库本目录，服务器持久副本在 `/opt/se2026/dogfooding`（含幂等状态文件 `.state.prod.json`，重跑只补缺）。执行审查记录见 PR #137 关联讨论与组长侧留痕。

## 执行（服务器上，`ubuntu` 用户）

```bash
scp -r se2026-dogfooding ubuntu@82.156.156.94:/tmp/
ssh ubuntu@82.156.156.94
cd /tmp/se2026-dogfooding
read -rs SEED_PASSWORD && export SEED_PASSWORD   # 粘贴四个账号的密码，回车
bash run-on-server.sh
```

脚本做三件事：备份数据库 → 录入 → 打印课题组下的计数。可以重复执行，已完成的步骤记在 `.state.prod.json`。

- 数据库口令从 `/opt/se2026/deploy/.env.prod` 读，不回显。
- 改时间戳只动这四个人和这个课题组自己的行，不影响库里其他用户。
- 服务器上没有 node 时会自动借 `node:22-alpine` 容器运行。
