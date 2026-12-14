/**
 * 项目立项审批真库集成（线②，卡 A-2）。
 *
 * 覆盖验收要点里的完整链路：
 *   勾审批创建（项目与审批单同事务）→ 拦截建任务 / 里程碑 → 拦截删项目 →
 *   驳回带理由 → 查看理由 → 重提 → 再拦截 → 通过放行；
 *   以及兼容性（不勾审批与历史行为一致）与审批人资格负例。
 *
 * 数据隔离：用户名前缀 t2b_ + 运行时间戳；开场与收尾各清理一次
 * （按外键依赖顺序物理删，仅测试代码允许物理删）。
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
  createIntegrationApp,
  envelope,
  maybe,
  registerUser,
  RUN,
} from './setup';

const PREFIX = 't2b_';

interface ProjectItem {
  id: string;
  teamId: string;
  name: string;
  approvalStatus: string;
}

interface ApprovalItem {
  id: string;
  type: string;
  status: string;
  comment: string;
  canDecide: boolean;
  ref: { type: string; id: string; title: string };
}

interface User {
  token: string;
  userId: string;
  username: string;
}

maybe('项目立项审批真库集成（线②）', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  /** 课题组 A：组长 owner、管理员 admin、普通成员 member / member2 */
  let owner: User;
  let admin: User;
  let member: User;
  let member2: User;
  /** 课题组 B 的组长（他组） */
  let outsider: User;
  let teamA: { id: string; inviteCode: string };

  /** 带登录态的请求（请求头必须设在具体的请求实例上） */
  function api(token: string) {
    const server = app.getHttpServer();
    const auth = (req: request.Test) =>
      req.set('Authorization', `Bearer ${token}`);
    return {
      get: (path: string) => auth(request(server).get(`/api/v1${path}`)),
      post: (path: string, body?: Record<string, unknown>) =>
        auth(request(server).post(`/api/v1${path}`)).send(body),
      put: (path: string, body?: Record<string, unknown>) =>
        auth(request(server).put(`/api/v1${path}`)).send(body),
      del: (path: string) => auth(request(server).delete(`/api/v1${path}`)),
    };
  }

  /** 创建项目（可勾选提交审批），返回条目 */
  async function createProject(
    user: User,
    body: Record<string, unknown>,
  ): Promise<ProjectItem> {
    const res = await api(user.token)
      .post('/projects', { teamId: teamA.id, ...body })
      .expect(201);
    const item = envelope<ProjectItem>(res).data;
    if (!item) throw new Error(`建项目失败：${JSON.stringify(res.body)}`);
    return item;
  }

  /** 给项目提交审批并返回审批单 */
  async function submitApproval(
    user: User,
    refId: string,
    approverId: string,
    note?: string,
  ): Promise<ApprovalItem> {
    const res = await api(user.token)
      .post('/approvals', {
        type: 'project_founding',
        refId,
        approverId,
        ...(note === undefined ? {} : { note }),
      })
      .expect(201);
    const item = envelope<ApprovalItem>(res).data;
    if (!item) throw new Error(`提交审批失败：${JSON.stringify(res.body)}`);
    return item;
  }

  /** 审批决定（通过 / 驳回），返回原始响应供断言状态码 */
  function decide(
    user: User,
    approvalId: string,
    decision: 'approved' | 'rejected',
    comment?: string,
  ): request.Test {
    return api(user.token).put(`/approvals/${approvalId}/decide`, {
      decision,
      ...(comment === undefined ? {} : { comment }),
    });
  }

  /** 某人收到的、指向某张审批单的通知 */
  async function noticesTo(user: User, approvalId: string) {
    return prisma.notification.findMany({
      where: {
        userId: BigInt(user.userId),
        refType: 'approval',
        refId: BigInt(approvalId),
        deleted: 0,
      },
      orderBy: { id: 'asc' },
    });
  }

  /**
   * 物理清理本套件产生的数据，按外键依赖顺序：
   * 通知 → 审批单 → 成果 → 埋点 → 项目 → 组成员 → 课题组 → 用户。
   */
  async function purge() {
    const users = await prisma.user.findMany({
      where: { username: { startsWith: PREFIX } },
      select: { id: true },
    });
    const userIds = users.map((user) => user.id);
    if (userIds.length === 0) return;
    const teams = await prisma.team.findMany({
      where: { ownerId: { in: userIds } },
      select: { id: true },
    });
    const teamIds = teams.map((team) => team.id);
    const projects = await prisma.project.findMany({
      where: { teamId: { in: teamIds } },
      select: { id: true },
    });
    const projectIds = projects.map((project) => project.id);
    const achievements = await prisma.achievement.findMany({
      where: { projectId: { in: projectIds } },
      select: { id: true },
    });
    const achievementIds = achievements.map((row) => row.id);
    const tasks = await prisma.task.findMany({
      where: { projectId: { in: projectIds } },
      select: { id: true },
    });
    const taskIds = tasks.map((row) => row.id);

    await prisma.$transaction(
      async (tx) => {
        await tx.notification.deleteMany({
          where: { userId: { in: userIds } },
        });
        await tx.approval.deleteMany({
          where: {
            OR: [
              { teamId: { in: teamIds } },
              { applicantId: { in: userIds } },
              { approverId: { in: userIds } },
            ],
          },
        });
        await tx.achievementMember.deleteMany({
          where: { achievementId: { in: achievementIds } },
        });
        await tx.achievement.deleteMany({
          where: { id: { in: achievementIds } },
        });
        await tx.activityLog.deleteMany({
          where: { teamId: { in: teamIds } },
        });
        await tx.task.deleteMany({ where: { id: { in: taskIds } } });
        await tx.milestone.deleteMany({
          where: { projectId: { in: projectIds } },
        });
        await tx.projectMember.deleteMany({
          where: { projectId: { in: projectIds } },
        });
        await tx.project.deleteMany({ where: { id: { in: projectIds } } });
        await tx.teamMember.deleteMany({
          where: {
            OR: [{ teamId: { in: teamIds } }, { userId: { in: userIds } }],
          },
        });
        await tx.team.deleteMany({ where: { id: { in: teamIds } } });
        await tx.user.deleteMany({ where: { id: { in: userIds } } });
      },
      { timeout: 30000 },
    );
  }

  beforeAll(async () => {
    app = await createIntegrationApp();
    prisma = app.get(PrismaService);
    await purge();
    owner = await registerUser(app, `${PREFIX}owner_${RUN}`);
    admin = await registerUser(app, `${PREFIX}admin_${RUN}`);
    member = await registerUser(app, `${PREFIX}member_${RUN}`);
    member2 = await registerUser(app, `${PREFIX}member2_${RUN}`);
    outsider = await registerUser(app, `${PREFIX}outsider_${RUN}`);

    const createdA = envelope<{ id: string; inviteCode: string }>(
      await api(owner.token)
        .post('/teams', { name: `立项A_${RUN}` })
        .expect(201),
    ).data;
    if (!createdA) throw new Error('建课题组 A 失败');
    teamA = { id: createdA.id, inviteCode: createdA.inviteCode };
    for (const user of [admin, member, member2]) {
      await api(user.token)
        .post('/teams/join', { inviteCode: teamA.inviteCode })
        .expect(201);
    }
    await api(owner.token)
      .put(`/teams/${teamA.id}/members/${admin.userId}/role`, { role: 'admin' })
      .expect(200);
  });

  it('全链：勾审批创建 → 拦截 → 驳回带理由 → 重提 → 通过放行', async () => {
    const name = `IT立项全链_${RUN}`;
    // 普通成员创建项目并勾选提交审批：项目与审批单同事务落库
    const created = await createProject(member, {
      name,
      submitApproval: true,
      approverId: admin.userId,
    });
    const pid = BigInt(created.id);
    expect(created.approvalStatus).toBe('pending');
    // 真库：项目行 pending，且恰有一张指向它的待审批单
    expect(
      await prisma.project.findUniqueOrThrow({ where: { id: pid } }),
    ).toMatchObject({ approvalStatus: 'pending' });
    const approvalRow = await prisma.approval.findFirstOrThrow({
      where: { refType: 'project', refId: pid, deleted: 0 },
    });
    expect(approvalRow).toMatchObject({
      type: 'project_founding',
      status: 'pending',
      applicantId: BigInt(member.userId),
      approverId: BigInt(admin.userId),
      teamId: BigInt(teamA.id),
    });
    // 真库：审批人收到「提交审批」通知
    const notices = await noticesTo(admin, approvalRow.id.toString());
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      type: 'approval_submitted',
      refType: 'approval',
    });
    expect(notices[0].title).toContain(`提交了项目《${name}》的立项审批`);

    // 待审批：建任务 / 建里程碑 403，删项目 409
    await api(member.token)
      .post('/tasks', { projectId: created.id, title: `IT任务_${RUN}` })
      .expect(403);
    await api(member.token)
      .post('/milestones', { projectId: created.id, name: `IT里程碑_${RUN}` })
      .expect(403);
    const delBlocked = await api(member.token)
      .del(`/projects/${created.id}`)
      .expect(409);
    expect(envelope<null>(delBlocked).message).toBe(
      '项目正在审批中，暂不能删除',
    );

    // 待审批：不能通过 PUT 变更 status（403），真库状态保持 planning（Issue #121）
    const statusBlocked = await api(member.token)
      .put(`/projects/${created.id}`, { status: 'active' })
      .expect(403);
    expect(envelope<null>(statusBlocked).message).toBe(
      '项目审批中，暂不能变更状态',
    );
    expect(
      await prisma.project.findUniqueOrThrow({ where: { id: pid } }),
    ).toMatchObject({ status: 'planning' });

    // 待审批：名称 / 简介 / 日期仍可编辑，真库 description 更新且 status 不变
    await api(member.token)
      .put(`/projects/${created.id}`, { description: '待审批补充说明' })
      .expect(200);
    expect(
      await prisma.project.findUniqueOrThrow({ where: { id: pid } }),
    ).toMatchObject({ description: '待审批补充说明', status: 'planning' });

    // 审批中不能重提：POST /approvals 409
    const resubmitEarly = await api(member.token)
      .post('/approvals', {
        type: 'project_founding',
        refId: created.id,
        approverId: owner.userId,
      })
      .expect(409);
    expect(envelope<null>(resubmitEarly).message).toBe('该项目已在审批中');

    // 驳回（理由必填已由 A-1 覆盖，这里带理由驳回）
    await decide(
      admin,
      approvalRow.id.toString(),
      'rejected',
      '研究目标不清晰，请修改后重提',
    ).expect(200);
    expect(
      await prisma.project.findUniqueOrThrow({ where: { id: pid } }),
    ).toMatchObject({ approvalStatus: 'rejected' });

    // 已驳回：确实允许变更 status（先改 archived 证明不是「同值放行」）
    await api(member.token)
      .put(`/projects/${created.id}`, { status: 'archived' })
      .expect(200);
    expect(
      await prisma.project.findUniqueOrThrow({ where: { id: pid } }),
    ).toMatchObject({ status: 'archived', approvalStatus: 'rejected' });

    // 已驳回：再改回 planning 并补简介后重提（Issue #121）
    await api(member.token)
      .put(`/projects/${created.id}`, {
        status: 'planning',
        description: '按意见修改',
      })
      .expect(200);
    expect(
      await prisma.project.findUniqueOrThrow({ where: { id: pid } }),
    ).toMatchObject({
      status: 'planning',
      description: '按意见修改',
      approvalStatus: 'rejected',
    });

    // 已驳回：建任务仍 403；申请人能在详情里看到驳回理由
    const afterReject = await api(member.token)
      .post('/tasks', { projectId: created.id, title: `IT任务_${RUN}` })
      .expect(403);
    expect(envelope<null>(afterReject).message).toBe(
      '项目审批未通过，暂不能新建任务；可查看驳回理由并修改后重提审批',
    );
    const detail = envelope<ApprovalItem>(
      await api(member.token).get(`/approvals/${approvalRow.id}`).expect(200),
    ).data;
    expect(detail).toMatchObject({
      status: 'rejected',
      comment: '研究目标不清晰，请修改后重提',
    });

    // 修改后重提（换组长审批）：pending 回来，仍拦截
    const second = await submitApproval(member, created.id, owner.userId);
    expect(second.status).toBe('pending');
    expect(
      await prisma.approval.count({
        where: { refType: 'project', refId: pid, deleted: 0 },
      }),
    ).toBe(2);
    await api(member.token)
      .post('/tasks', { projectId: created.id, title: `IT任务_${RUN}` })
      .expect(403);

    // 通过放行：任务 / 里程碑可建，项目可删
    await decide(owner, second.id, 'approved', '通过').expect(200);
    expect(
      await prisma.project.findUniqueOrThrow({ where: { id: pid } }),
    ).toMatchObject({ approvalStatus: 'approved' });

    // 已通过：PUT 变更 status 放行，真库写入 active（Issue #121）
    await api(member.token)
      .put(`/projects/${created.id}`, { status: 'active' })
      .expect(200);
    expect(
      await prisma.project.findUniqueOrThrow({ where: { id: pid } }),
    ).toMatchObject({ status: 'active', approvalStatus: 'approved' });
    const task = envelope<{ id: string }>(
      await api(member.token)
        .post('/tasks', { projectId: created.id, title: `IT任务_${RUN}` })
        .expect(201),
    ).data;
    expect(task?.id).toBeTruthy();
    await api(member.token)
      .post('/milestones', { projectId: created.id, name: `IT里程碑_${RUN}` })
      .expect(201);
    // 删除清理：已通过的项目可以删
    await api(member.token).del(`/projects/${created.id}`).expect(200);
    expect(
      await prisma.project.findUniqueOrThrow({ where: { id: pid } }),
    ).toMatchObject({ deleted: 1 });

    // 申请人两条结果通知：驳回一条 + 通过一条（重提那张）
    const allNotices = await noticesTo(member, approvalRow.id.toString());
    const secondNotices = await noticesTo(member, second.id);
    expect(
      allNotices
        .map((row) => row.type)
        .concat(secondNotices.map((r) => r.type)),
    ).toEqual(['approval_rejected', 'approval_approved']);
  });

  it('不勾审批：与历史行为一致（none，立即可建任务）', async () => {
    const created = await createProject(member, {
      name: `IT兼容_${RUN}`,
    });
    expect(created.approvalStatus).toBe('none');
    expect(
      await prisma.project.findUniqueOrThrow({
        where: { id: BigInt(created.id) },
      }),
    ).toMatchObject({ approvalStatus: 'none' });
    expect(
      await prisma.approval.count({
        where: { refType: 'project', refId: BigInt(created.id) },
      }),
    ).toBe(0);
    // none 存量项目：PUT 变更 status 放行，真库写入 active（Issue #121）
    await api(member.token)
      .put(`/projects/${created.id}`, { status: 'active' })
      .expect(200);
    expect(
      await prisma.project.findUniqueOrThrow({
        where: { id: BigInt(created.id) },
      }),
    ).toMatchObject({ status: 'active' });
    // 列表与详情都带出 approvalStatus
    const list = envelope<{ list: ProjectItem[] }>(
      await api(member.token).get('/projects?size=100').expect(200),
    ).data;
    const listed = list?.list.find((row) => row.id === created.id);
    expect(listed).toMatchObject({ approvalStatus: 'none' });
    await api(member.token)
      .post('/tasks', { projectId: created.id, title: `IT任务_${RUN}` })
      .expect(201);
    // 没有在途审批，项目可直接删除
    await api(member.token).del(`/projects/${created.id}`).expect(200);
  });

  it('创建即提交的审批单走同一套决定权限：并发决定只成一次', async () => {
    const created = await createProject(member2, {
      name: `IT并发决定_${RUN}`,
      submitApproval: true,
      approverId: admin.userId,
    });
    const approvalRow = await prisma.approval.findFirstOrThrow({
      where: { refType: 'project', refId: BigInt(created.id), deleted: 0 },
    });
    const approvalId = approvalRow.id.toString();

    // 他组组长与组内普通成员：404 / 403（决定权限与 A-1 同口径）
    const foreign = await decide(outsider, approvalId, 'approved').expect(404);
    expect(envelope<null>(foreign).message).toBe('审批不存在');
    const notApprover = await decide(member, approvalId, 'approved').expect(
      403,
    );
    expect(envelope<null>(notApprover).message).toBe(
      '仅指定的审批人或课题组组长可处理该审批',
    );

    // 指定审批人（admin）与组长兜底（owner）并发决定同一张单：恰好一个 200，另一个 409
    const [first, second] = await Promise.all([
      decide(admin, approvalId, 'approved', '并发通过').expect((res) => {
        expect([200, 409]).toContain(res.status);
      }),
      decide(owner, approvalId, 'rejected', '并发驳回').expect((res) => {
        expect([200, 409]).toContain(res.status);
      }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 409]);

    // 真库：结论唯一且与项目状态一致
    const finalApproval = await prisma.approval.findUniqueOrThrow({
      where: { id: approvalRow.id },
    });
    expect(['approved', 'rejected']).toContain(finalApproval.status);
    expect(
      await prisma.project.findUniqueOrThrow({
        where: { id: BigInt(created.id) },
      }),
    ).toMatchObject({ approvalStatus: finalApproval.status });
    // 申请人恰一条结果通知
    expect(await noticesTo(member2, approvalId)).toHaveLength(1);
    // 已处理后不能再批
    const repeat = await decide(owner, approvalId, 'approved').expect(409);
    expect(envelope<null>(repeat).message).toBe('该审批已处理');
  });

  it('审批人资格负例：普通成员 / 申请人本人 / 他组组长创建即提交都 400 且不落库', async () => {
    const name = `IT资格负例_${RUN}`;
    // member 名下的审批单数：失败创建前后必须一致（三笔都没有留下半成品）
    const approvalsBefore = await prisma.approval.count({
      where: { applicantId: BigInt(member.userId) },
    });

    // 审批人是普通成员 → 400，项目没有创建
    const notEligible = await api(member.token)
      .post('/projects', {
        teamId: teamA.id,
        name,
        submitApproval: true,
        approverId: member2.userId,
      })
      .expect(400);
    expect(envelope<null>(notEligible).message).toBe(
      '审批人需为该课题组的组长或管理员',
    );

    // 审批人是申请人本人 → 400
    const self = await api(member.token)
      .post('/projects', {
        teamId: teamA.id,
        name,
        submitApproval: true,
        approverId: member.userId,
      })
      .expect(400);
    expect(envelope<null>(self).message).toBe('审批人不能是申请人本人');

    // 审批人是他组组长（不是本组成员）→ 400
    const foreign = await api(member.token)
      .post('/projects', {
        teamId: teamA.id,
        name,
        submitApproval: true,
        approverId: outsider.userId,
      })
      .expect(400);
    expect(envelope<null>(foreign).message).toBe(
      '审批人需为该课题组的组长或管理员',
    );

    // 没有留下审批单，也没有留下项目
    expect(
      await prisma.approval.count({
        where: { applicantId: BigInt(member.userId) },
      }),
    ).toBe(approvalsBefore);
    expect(await prisma.project.count({ where: { name } })).toBe(0);
  });

  afterAll(async () => {
    await purge();
    await app.close();
  });
});
