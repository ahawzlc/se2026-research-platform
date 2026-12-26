/**
 * 审批中心真库集成（线②，卡 A-1）。
 *
 * 真库验证点（mock 单测覆盖不到的）：
 *   - 条件更新真实生效：并发审批同一张单恰好一个成功（防双批），并发重复提交恰好一张单；
 *   - 审批单与对象的 approval_status 在同一事务里同步，落败一方整体回滚、不留半成品；
 *   - 通知经真实 NotificationsService 落库，三类通知各恰一条，refType / refId 指向审批单；
 *   - 逻辑删除过滤真实生效：审批单与被审批对象被删后不可见，行仍在库中；
 *   - 权限负例：他组 404、本组非审批人 403、被降级的审批人 403、审批人资格不符 400。
 *
 * 数据隔离：用户名前缀 t2a_ + 运行时间戳；开场与收尾各清理一次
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

const PREFIX = 't2a_';

/** 审批单条目（断言时只取关心的字段） */
interface ApprovalItem {
  id: string;
  type: string;
  status: string;
  note: string;
  comment: string;
  canDecide: boolean;
  decidedAt: string;
  team: { id: string; name: string };
  ref: {
    type: string;
    id: string;
    title: string;
    projectId: string;
    deleted: boolean;
  };
  applicant: { id: string; nickname: string; avatar: string };
  approver: { id: string; nickname: string; avatar: string };
}

interface ApprovalPage {
  list: ApprovalItem[];
  total: number;
  page: number;
  size: number;
}

interface NoticeRow {
  id: string;
  type: string;
  title: string;
  refType: string;
  refId: string;
}

interface User {
  token: string;
  userId: string;
  username: string;
}

maybe('审批中心真库集成（线②）', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  /** 课题组 A：组长 owner、管理员 admin、普通成员 member / member2 */
  let owner: User;
  let admin: User;
  let member: User;
  let member2: User;
  /** 课题组 B 的组长（他组成员）与没有加入任何课题组的用户 */
  let outsider: User;
  let loner: User;
  let teamA: { id: string; inviteCode: string };
  let teamB: { id: string; inviteCode: string };

  /** 带登录态的请求（请求头必须设在具体的 get/post 实例上） */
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

  /** 建项目并返回 id（默认挂在课题组 A） */
  async function createProject(
    user: User,
    name: string,
    teamId: string = teamA.id,
  ): Promise<string> {
    const res = await api(user.token)
      .post('/projects', { teamId, name })
      .expect(201);
    const id = envelope<{ id: string }>(res).data?.id;
    if (!id) throw new Error(`建项目失败：${JSON.stringify(res.body)}`);
    return id;
  }

  /** 建成果并返回 id */
  async function createAchievement(
    user: User,
    projectId: string,
    title: string,
  ): Promise<string> {
    const res = await api(user.token)
      .post('/achievements', { projectId, type: 'paper', title })
      .expect(201);
    const id = envelope<{ id: string }>(res).data?.id;
    if (!id) throw new Error(`建成果失败：${JSON.stringify(res.body)}`);
    return id;
  }

  /** 提交审批并返回审批单 */
  async function submit(
    user: User,
    payload: {
      type: 'project_founding' | 'achievement_report';
      refId: string;
      approverId: string;
      note?: string;
    },
  ): Promise<ApprovalItem> {
    const res = await api(user.token).post('/approvals', payload).expect(201);
    const item = envelope<ApprovalItem>(res).data;
    if (!item) throw new Error(`提交审批失败：${JSON.stringify(res.body)}`);
    return item;
  }

  /** 审批（通过 / 驳回），返回原始响应供断言状态码 */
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

  async function list(user: User, query: string): Promise<ApprovalPage> {
    const res = await api(user.token).get(`/approvals${query}`).expect(200);
    const page = envelope<ApprovalPage>(res).data;
    if (!page) throw new Error(`列表失败：${JSON.stringify(res.body)}`);
    return page;
  }

  /** 某人收到的、指向某张审批单的通知（直接查库，不经过列表接口的分页） */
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

  /** 从返回的审批单里找出指定 id 的那一张，找不到就让用例失败 */
  function pick(page: ApprovalPage, id: string): ApprovalItem {
    const found = page.list.find((item) => item.id === id);
    if (!found) throw new Error(`列表里没有审批单 ${id}`);
    return found;
  }

  /**
   * 物理清理本套件产生的数据（仅测试代码允许物理删），按外键依赖顺序：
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
    loner = await registerUser(app, `${PREFIX}loner_${RUN}`);

    // 课题组 A：owner 建组；admin / member / member2 凭邀请码入组；admin 被提为管理员
    const createdA = envelope<{ id: string; inviteCode: string }>(
      await api(owner.token)
        .post('/teams', { name: `审批A_${RUN}` })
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
    // 课题组 B：outsider 建组
    const createdB = envelope<{ id: string; inviteCode: string }>(
      await api(outsider.token)
        .post('/teams', { name: `审批B_${RUN}` })
        .expect(201),
    ).data;
    if (!createdB) throw new Error('建课题组 B 失败');
    teamB = { id: createdB.id, inviteCode: createdB.inviteCode };
  });

  afterAll(async () => {
    if (prisma) await purge();
    await app.close();
  });

  it('提交 → 通知审批人 → 通过：审批单与对象的 approval_status 同步落库，申请人收到结果通知', async () => {
    const name = `IT立项通过_${RUN}`;
    const projectId = await createProject(member, name);
    const pid = BigInt(projectId);

    // 存量行为不变：没提交审批的新项目是 none
    expect(
      await prisma.project.findUnique({ where: { id: pid } }),
    ).toMatchObject({ approvalStatus: 'none' });

    const approval = await submit(member, {
      type: 'project_founding',
      refId: projectId,
      approverId: owner.userId,
      note: '请审阅',
    });
    const aid = BigInt(approval.id);
    expect(approval).toMatchObject({
      type: 'project_founding',
      status: 'pending',
      note: '请审阅',
      comment: '',
      decidedAt: '',
      canDecide: false,
      team: { id: teamA.id },
      ref: {
        type: 'project',
        id: projectId,
        title: name,
        projectId,
        deleted: false,
      },
      applicant: { id: member.userId },
      approver: { id: owner.userId },
    });

    // 真库：对象转 pending；审批单各列如实落库
    expect(
      await prisma.project.findUnique({ where: { id: pid } }),
    ).toMatchObject({ approvalStatus: 'pending' });
    const row = await prisma.approval.findUniqueOrThrow({ where: { id: aid } });
    expect(row).toMatchObject({
      teamId: BigInt(teamA.id),
      type: 'project_founding',
      refType: 'project',
      refId: pid,
      applicantId: BigInt(member.userId),
      approverId: BigInt(owner.userId),
      status: 'pending',
      note: '请审阅',
      comment: '',
      decidedAt: null,
      deleted: 0,
    });

    // 真库：审批人收到「提交审批」通知，跳转来源指向审批单；铃铛接口读得到同一条
    const submitted = await noticesTo(owner, approval.id);
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
      type: 'approval_submitted',
      refType: 'approval',
      refId: aid,
    });
    expect(submitted[0].title).toContain(`提交了项目《${name}》的立项审批`);
    const bell = envelope<{ list: NoticeRow[] }>(
      await api(owner.token).get('/notifications?unreadOnly=true').expect(200),
    ).data;
    expect(bell?.list.map((item) => item.id)).toContain(
      submitted[0].id.toString(),
    );

    // 审批人的收件箱里有这张单，且此刻可以处理
    const inbox = await list(owner, '?box=inbox&status=pending');
    expect(pick(inbox, approval.id)).toMatchObject({
      status: 'pending',
      canDecide: true,
    });

    // 通过
    const approved = envelope<ApprovalItem>(
      await decide(owner, approval.id, 'approved', '材料齐全').expect(200),
    ).data;
    expect(approved).toMatchObject({
      id: approval.id,
      status: 'approved',
      comment: '材料齐全',
      canDecide: false,
    });
    expect(approved?.decidedAt).not.toBe('');

    // 真库：审批单与对象同时转 approved，审批时间已写
    const decided = await prisma.approval.findUniqueOrThrow({
      where: { id: aid },
    });
    expect(decided).toMatchObject({
      status: 'approved',
      comment: '材料齐全',
    });
    expect(decided.decidedAt).not.toBeNull();
    expect(
      await prisma.project.findUnique({ where: { id: pid } }),
    ).toMatchObject({ approvalStatus: 'approved' });

    // 真库：申请人恰收到一条「通过」通知
    const results = await noticesTo(member, approval.id);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      type: 'approval_approved',
      refType: 'approval',
      refId: aid,
    });
    expect(results[0].title).toContain(
      `通过了你提交的项目《${name}》的立项审批`,
    );

    // 申请人的发件箱里这张单已是 approved，且自己不能批
    const outbox = await list(member, '?box=outbox&status=approved');
    expect(pick(outbox, approval.id)).toMatchObject({
      status: 'approved',
      canDecide: false,
    });
  });

  it('驳回 → 修改后重提 → 通过：重提新增一行，被驳回的那张留作历史', async () => {
    const name = `IT驳回重提_${RUN}`;
    const projectId = await createProject(member, name);
    const pid = BigInt(projectId);
    const first = await submit(member, {
      type: 'project_founding',
      refId: projectId,
      approverId: admin.userId,
    });

    // 驳回理由必填
    const noReason = await decide(admin, first.id, 'rejected').expect(400);
    expect(envelope<null>(noReason).message).toBe('驳回时必须填写理由');
    const blankReason = await decide(admin, first.id, 'rejected', '   ').expect(
      400,
    );
    expect(envelope<null>(blankReason).message).toBe('驳回时必须填写理由');
    expect(
      await prisma.approval.findUniqueOrThrow({
        where: { id: BigInt(first.id) },
      }),
    ).toMatchObject({ status: 'pending', comment: '' });

    // 驳回
    const rejected = envelope<ApprovalItem>(
      await decide(admin, first.id, 'rejected', '研究目标不清晰').expect(200),
    ).data;
    expect(rejected).toMatchObject({
      id: first.id,
      status: 'rejected',
      comment: '研究目标不清晰',
      canDecide: false,
    });
    expect(
      await prisma.project.findUnique({ where: { id: pid } }),
    ).toMatchObject({ approvalStatus: 'rejected' });
    const results = await noticesTo(member, first.id);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      type: 'approval_rejected',
      refId: BigInt(first.id),
    });
    expect(results[0].title).toContain(
      `驳回了你提交的项目《${name}》的立项审批`,
    );

    // 修改后重提：新的一张单，旧单不动
    const second = await submit(member, {
      type: 'project_founding',
      refId: projectId,
      approverId: admin.userId,
      note: '已补充研究目标',
    });
    expect(second.id).not.toBe(first.id);
    expect(second).toMatchObject({
      status: 'pending',
      note: '已补充研究目标',
      comment: '',
    });
    const history = await prisma.approval.findMany({
      where: { refType: 'project', refId: pid },
      orderBy: { id: 'asc' },
    });
    expect(history.map((row) => [row.id.toString(), row.status])).toEqual([
      [first.id, 'rejected'],
      [second.id, 'pending'],
    ]);
    expect(history[0].comment).toBe('研究目标不清晰');
    expect(
      await prisma.project.findUnique({ where: { id: pid } }),
    ).toMatchObject({ approvalStatus: 'pending' });
    // 新单也通知了审批人；旧单的通知不重复
    expect(await noticesTo(admin, second.id)).toHaveLength(1);

    // 已处理页签（已通过 + 已驳回）能看到被驳回的旧单，看不到新单
    const handled = await list(admin, '?box=inbox&status=approved,rejected');
    expect(pick(handled, first.id).status).toBe('rejected');
    expect(handled.list.some((item) => item.id === second.id)).toBe(false);

    // 第二次通过
    await decide(admin, second.id, 'approved').expect(200);
    expect(
      await prisma.project.findUnique({ where: { id: pid } }),
    ).toMatchObject({ approvalStatus: 'approved' });
    const after = await prisma.approval.findMany({
      where: { refType: 'project', refId: pid },
      orderBy: { id: 'asc' },
    });
    expect(after.map((row) => row.status)).toEqual(['rejected', 'approved']);
  });

  it('重复审批与状态不符的提交 → 409，数据与通知都不变', async () => {
    const name = `IT重复_${RUN}`;
    const projectId = await createProject(member, name);
    const approval = await submit(member, {
      type: 'project_founding',
      refId: projectId,
      approverId: owner.userId,
    });

    // 审批中不能再提交
    const again = await api(member.token)
      .post('/approvals', {
        type: 'project_founding',
        refId: projectId,
        approverId: owner.userId,
      })
      .expect(409);
    expect(envelope<null>(again).message).toBe('该项目已在审批中');

    await decide(owner, approval.id, 'approved').expect(200);

    // 已处理：再批一次 409
    const repeat = await decide(owner, approval.id, 'approved').expect(409);
    expect(envelope<null>(repeat).message).toBe('该审批已处理');
    const flip = await decide(
      owner,
      approval.id,
      'rejected',
      '改主意了',
    ).expect(409);
    expect(envelope<null>(flip).message).toBe('该审批已处理');

    // 真库：结论与意见没有被第二次请求改写，通知仍只有一条
    expect(
      await prisma.approval.findUniqueOrThrow({
        where: { id: BigInt(approval.id) },
      }),
    ).toMatchObject({ status: 'approved', comment: '' });
    expect(await noticesTo(member, approval.id)).toHaveLength(1);

    // 已通过：不能再提交
    const resubmit = await api(member.token)
      .post('/approvals', {
        type: 'project_founding',
        refId: projectId,
        approverId: owner.userId,
      })
      .expect(409);
    expect(envelope<null>(resubmit).message).toBe(
      '该项目已通过审批，不能再次提交',
    );
    expect(
      await prisma.approval.count({
        where: { refType: 'project', refId: BigInt(projectId) },
      }),
    ).toBe(1);
  });

  it('权限负例：他组 404、无组用户看不到、本组非审批人 403、被降级的审批人 403', async () => {
    const projectId = await createProject(member, `IT越权_${RUN}`);
    const approval = await submit(member, {
      type: 'project_founding',
      refId: projectId,
      approverId: owner.userId,
    });

    // 他组组长（B 组）：详情 / 审批一律 404，不泄露审批单是否存在
    for (const res of [
      await api(outsider.token).get(`/approvals/${approval.id}`).expect(404),
      await decide(outsider, approval.id, 'approved').expect(404),
    ]) {
      expect(envelope<null>(res).code).toBe(404);
      expect(envelope<null>(res).message).toBe('审批不存在');
    }
    // 替 A 组项目提交审批：他组申请人同样 404，且与「项目不存在」同一句话
    const cross = await api(outsider.token)
      .post('/approvals', {
        type: 'project_founding',
        refId: projectId,
        approverId: outsider.userId,
      })
      .expect(404);
    expect(envelope<null>(cross).message).toBe('项目不存在');
    // 他组对象在申请人视角同样是 404（member 不是 B 组成员）
    const foreign = await createProject(
      outsider,
      `IT他组项目_${RUN}`,
      teamB.id,
    );
    const notMine = await api(member.token)
      .post('/approvals', {
        type: 'project_founding',
        refId: foreign,
        approverId: owner.userId,
      })
      .expect(404);
    expect(envelope<null>(notMine).message).toBe('项目不存在');

    // 没有加入任何课题组的用户：两个箱子都是空的，按 id 取也是 404
    for (const box of ['inbox', 'outbox']) {
      expect(await list(loner, `?box=${box}`)).toMatchObject({
        list: [],
        total: 0,
      });
    }
    await api(loner.token).get(`/approvals/${approval.id}`).expect(404);

    // 申请人本人试图批自己提交的单 → 403
    const selfDecide = await decide(member, approval.id, 'approved').expect(
      403,
    );
    expect(envelope<null>(selfDecide).message).toBe('不能审批自己提交的申请');
    // 本组另一普通成员（不是指定审批人也不是组长）→ 403
    const otherMember = await decide(member2, approval.id, 'approved').expect(
      403,
    );
    expect(envelope<null>(otherMember).message).toBe(
      '仅指定的审批人或课题组组长可处理该审批',
    );
    // 本组管理员但不是这张单的指定审批人（审批人是 owner）→ 403
    const otherAdmin = await decide(admin, approval.id, 'approved').expect(403);
    expect(envelope<null>(otherAdmin).message).toBe(
      '仅指定的审批人或课题组组长可处理该审批',
    );
    // 本组成员可以看详情，但不能批
    expect(
      envelope<ApprovalItem>(
        await api(member.token).get(`/approvals/${approval.id}`).expect(200),
      ).data,
    ).toMatchObject({ id: approval.id, canDecide: false });

    // 真库：审批单仍是待审批，没有产生任何结果通知
    expect(
      await prisma.approval.findUniqueOrThrow({
        where: { id: BigInt(approval.id) },
      }),
    ).toMatchObject({ status: 'pending', decidedAt: null });
    expect(await noticesTo(member, approval.id)).toHaveLength(0);

    // 被降级的审批人：admin 是指定审批人，提交后被降为普通成员 → 403
    const demotedProject = await createProject(member, `IT降级_${RUN}`);
    const toAdmin = await submit(member, {
      type: 'project_founding',
      refId: demotedProject,
      approverId: admin.userId,
    });
    await api(owner.token)
      .put(`/teams/${teamA.id}/members/${admin.userId}/role`, {
        role: 'member',
      })
      .expect(200);
    try {
      const demoted = await decide(admin, toAdmin.id, 'approved').expect(403);
      expect(envelope<null>(demoted).message).toBe(
        '审批人需为课题组的组长或管理员',
      );
      // 此刻管理员视角的详情也标明不能批
      expect(
        envelope<ApprovalItem>(
          await api(admin.token).get(`/approvals/${toAdmin.id}`).expect(200),
        ).data,
      ).toMatchObject({ id: toAdmin.id, canDecide: false });
    } finally {
      await api(owner.token)
        .put(`/teams/${teamA.id}/members/${admin.userId}/role`, {
          role: 'admin',
        })
        .expect(200);
    }
    // 恢复管理员后就能批：权限以此刻的 team_member.role 为准
    expect(
      envelope<ApprovalItem>(
        await api(admin.token).get(`/approvals/${toAdmin.id}`).expect(200),
      ).data,
    ).toMatchObject({ canDecide: true });
    await decide(admin, toAdmin.id, 'approved').expect(200);

    // 组长兜底：指定审批人（admin）被降级后，组长可以代为兜底审批，避免单子卡死
    const fallbackProject = await createProject(member, `IT组长兜底_${RUN}`);
    const fallback = await submit(member, {
      type: 'project_founding',
      refId: fallbackProject,
      approverId: admin.userId,
    });
    await api(owner.token)
      .put(`/teams/${teamA.id}/members/${admin.userId}/role`, {
        role: 'member',
      })
      .expect(200);
    try {
      expect(
        envelope<ApprovalItem>(
          await api(owner.token).get(`/approvals/${fallback.id}`).expect(200),
        ).data,
      ).toMatchObject({ id: fallback.id, canDecide: true });
      const res = await decide(
        owner,
        fallback.id,
        'approved',
        '组长兜底',
      ).expect(200);
      expect(envelope<ApprovalItem>(res).data).toMatchObject({
        status: 'approved',
        comment: '组长兜底',
      });
      expect(await noticesTo(member, fallback.id)).toHaveLength(1);
    } finally {
      await api(owner.token)
        .put(`/teams/${teamA.id}/members/${admin.userId}/role`, {
          role: 'admin',
        })
        .expect(200);
    }

    // 硬约束：组长自己提交的单（指定 admin 审批），组长本人也不能自批
    const ownProject = await createProject(owner, `IT组长自批_${RUN}`);
    const ownApproval = await submit(owner, {
      type: 'project_founding',
      refId: ownProject,
      approverId: admin.userId,
    });
    expect(
      envelope<ApprovalItem>(
        await api(owner.token).get(`/approvals/${ownApproval.id}`).expect(200),
      ).data,
    ).toMatchObject({ id: ownApproval.id, canDecide: false });
    const ownSelf = await decide(owner, ownApproval.id, 'approved').expect(403);
    expect(envelope<null>(ownSelf).message).toBe('不能审批自己提交的申请');
  });

  it('审批人资格：本人 / 普通成员 / 他组成员都不能当审批人（400），对象不留痕', async () => {
    const projectId = await createProject(member, `IT审批人资格_${RUN}`);
    const pid = BigInt(projectId);
    const payload = { type: 'project_founding' as const, refId: projectId };
    const cases: Array<{ approverId: string; message: string }> = [
      { approverId: member.userId, message: '审批人不能是申请人本人' },
      {
        approverId: member2.userId,
        message: '审批人需为该课题组的组长或管理员',
      },
      {
        approverId: outsider.userId,
        message: '审批人需为该课题组的组长或管理员',
      },
      { approverId: loner.userId, message: '审批人需为该课题组的组长或管理员' },
      { approverId: '999999999', message: '审批人需为该课题组的组长或管理员' },
    ];
    for (const { approverId, message } of cases) {
      const res = await api(member.token)
        .post('/approvals', { ...payload, approverId })
        .expect(400);
      expect(envelope<null>(res).message).toBe(message);
    }
    // 真库：占位随事务回滚——对象仍是 none，没有审批单，也没有发给任何「审批人」的通知
    expect(
      await prisma.project.findUnique({ where: { id: pid } }),
    ).toMatchObject({ approvalStatus: 'none' });
    expect(await prisma.approval.count({ where: { refId: pid } })).toBe(0);
    const wouldBeApprovers = [member2, outsider, loner].map((user) =>
      BigInt(user.userId),
    );
    expect(
      await prisma.notification.count({
        where: {
          userId: { in: wouldBeApprovers },
          type: 'approval_submitted',
        },
      }),
    ).toBe(0);
  });

  it('并发审批同一张单：恰好一个成功、另一个 409，结论与通知都只有一份', async () => {
    // 多跑几轮，撞上并发窗口的概率更高
    for (let round = 1; round <= 5; round += 1) {
      const projectId = await createProject(
        member,
        `IT并发审批${round}_${RUN}`,
      );
      const approval = await submit(member, {
        type: 'project_founding',
        refId: projectId,
        approverId: owner.userId,
      });
      const aid = BigInt(approval.id);

      // 一个通过、一个驳回，同时到达
      const responses = await Promise.all([
        decide(owner, approval.id, 'approved', '同意'),
        decide(owner, approval.id, 'rejected', '不同意'),
      ]);
      expect(responses.map((res) => res.status).sort()).toEqual([200, 409]);
      const loser = responses.find((res) => res.status === 409);
      if (!loser) throw new Error('应恰有一个审批请求落败');
      expect(envelope<null>(loser).message).toBe('该审批已处理');

      // 真库：结论与胜出方一致，意见没有被落败方覆盖；对象与审批单同状态
      const won = responses.find((res) => res.status === 200);
      if (!won) throw new Error('应恰有一个审批请求成功');
      const winner = envelope<ApprovalItem>(won).data;
      const row = await prisma.approval.findUniqueOrThrow({
        where: { id: aid },
      });
      expect(row.status).toBe(winner?.status);
      expect(row.status === 'rejected' ? '不同意' : '同意').toBe(row.comment);
      expect(row.decidedAt).not.toBeNull();
      expect(
        await prisma.project.findUnique({ where: { id: BigInt(projectId) } }),
      ).toMatchObject({ approvalStatus: row.status });
      // 通知恰一条，类型与胜出方一致
      const notices = await noticesTo(member, approval.id);
      expect(notices).toHaveLength(1);
      expect(notices[0].type).toBe(
        row.status === 'approved' ? 'approval_approved' : 'approval_rejected',
      );

      // 同一结论并发两次：同样只有一个成功
      const projectId2 = await createProject(
        member,
        `IT并发双通过${round}_${RUN}`,
      );
      const approval2 = await submit(member, {
        type: 'project_founding',
        refId: projectId2,
        approverId: owner.userId,
      });
      const doubles = await Promise.all([
        decide(owner, approval2.id, 'approved'),
        decide(owner, approval2.id, 'approved'),
      ]);
      expect(doubles.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(await noticesTo(member, approval2.id)).toHaveLength(1);
    }
  });

  it('并发提交同一个项目：恰好一张审批单，通知恰一条', async () => {
    for (let round = 1; round <= 5; round += 1) {
      const projectId = await createProject(
        member,
        `IT并发提交${round}_${RUN}`,
      );
      const responses = await Promise.all([
        api(member.token).post('/approvals', {
          type: 'project_founding',
          refId: projectId,
          approverId: owner.userId,
        }),
        api(member.token).post('/approvals', {
          type: 'project_founding',
          refId: projectId,
          approverId: admin.userId,
        }),
      ]);
      expect(responses.map((res) => res.status).sort()).toEqual([201, 409]);
      const loser = responses.find((res) => res.status === 409);
      if (!loser) throw new Error('应恰有一次提交落败');
      expect(envelope<null>(loser).message).toBe('该项目已在审批中');

      const rows = await prisma.approval.findMany({
        where: { refType: 'project', refId: BigInt(projectId) },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('pending');
      // 通知发给胜出那次指定的审批人，且只有一条
      const notices = await prisma.notification.findMany({
        where: {
          type: 'approval_submitted',
          refType: 'approval',
          refId: rows[0].id,
        },
      });
      expect(notices).toHaveLength(1);
      expect(notices[0].userId).toBe(rows[0].approverId);
    }
  });

  it('列表口径：收件 / 发件分离、状态筛选、分页、逻辑删除后不可见', async () => {
    // member 连提三张单给 owner
    const created: ApprovalItem[] = [];
    for (const title of ['一', '二', '三']) {
      const projectId = await createProject(member, `IT列表${title}_${RUN}`);
      created.push(
        await submit(member, {
          type: 'project_founding',
          refId: projectId,
          approverId: owner.userId,
        }),
      );
    }
    await decide(owner, created[0].id, 'approved').expect(200);

    // 收件 / 发件分离：owner 的收件箱有、发件箱没有；member 反之
    const ownerInbox = await list(owner, '?box=inbox');
    const ownerOutbox = await list(owner, '?box=outbox');
    const memberOutbox = await list(member, '?box=outbox');
    const memberInbox = await list(member, '?box=inbox');
    for (const item of created) {
      expect(ownerInbox.list.some((row) => row.id === item.id)).toBe(true);
      expect(memberOutbox.list.some((row) => row.id === item.id)).toBe(true);
      expect(ownerOutbox.list.some((row) => row.id === item.id)).toBe(false);
    }
    expect(memberInbox.list).toEqual([]);

    // 状态筛选：待我审批里没有已通过的那张；已处理里有
    const pending = await list(owner, '?box=inbox&status=pending');
    const handled = await list(owner, '?box=inbox&status=approved,rejected');
    expect(pending.list.some((row) => row.id === created[0].id)).toBe(false);
    expect(pick(handled, created[0].id).status).toBe('approved');
    expect(pending.list.some((row) => row.id === created[2].id)).toBe(true);
    expect(handled.list.some((row) => row.id === created[2].id)).toBe(false);
    for (const row of pending.list) expect(row.status).toBe('pending');
    for (const row of handled.list)
      expect(['approved', 'rejected']).toContain(row.status);

    // 分页：按 id 倒序，两页不重不漏，total 不随分页变化
    const firstPage = await list(member, '?box=outbox&page=1&size=2');
    const secondPage = await list(member, '?box=outbox&page=2&size=2');
    expect(firstPage).toMatchObject({
      page: 1,
      size: 2,
      total: firstPage.total,
    });
    expect(secondPage).toMatchObject({
      page: 2,
      size: 2,
      total: firstPage.total,
    });
    expect(firstPage.list).toHaveLength(2);
    expect(firstPage.total).toBeGreaterThanOrEqual(4);
    const ids = [...firstPage.list, ...secondPage.list].map((row) =>
      BigInt(row.id),
    );
    expect(new Set(ids.map(String)).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort((a, b) => (a > b ? -1 : 1)));
    // 最新提交的那张排在最前
    expect(firstPage.list[0].id).toBe(created[2].id);

    // 逻辑删除：直接把一张审批单标为已删，列表与详情都不可见，行仍在库中
    const victim = created[1];
    await prisma.approval.update({
      where: { id: BigInt(victim.id) },
      data: { deleted: 1 },
    });
    expect(
      (await list(owner, '?box=inbox')).list.some(
        (row) => row.id === victim.id,
      ),
    ).toBe(false);
    await api(owner.token).get(`/approvals/${victim.id}`).expect(404);
    await decide(owner, victim.id, 'approved').expect(404);
    expect(
      await prisma.approval.findUnique({ where: { id: BigInt(victim.id) } }),
    ).toMatchObject({ deleted: 1, status: 'pending' });
  });

  it('退出课题组后，相关的收件与发件都不再可见', async () => {
    const projectId = await createProject(member2, `IT退组_${RUN}`);
    const approval = await submit(member2, {
      type: 'project_founding',
      refId: projectId,
      approverId: owner.userId,
    });
    expect(
      (await list(member2, '?box=outbox')).list.some(
        (row) => row.id === approval.id,
      ),
    ).toBe(true);

    await api(member2.token).post(`/teams/${teamA.id}/leave`).expect(200);

    expect(await list(member2, '?box=outbox')).toMatchObject({
      list: [],
      total: 0,
    });
    await api(member2.token).get(`/approvals/${approval.id}`).expect(404);
    // 组长仍能看到并处理这张单（申请人信息随单保留）
    const ownerInbox = await list(owner, '?box=inbox&status=pending');
    expect(pick(ownerInbox, approval.id)).toMatchObject({
      applicant: { id: member2.userId },
      canDecide: true,
    });
    await decide(owner, approval.id, 'approved').expect(200);
  });

  it('待审批中的项目不能删除（卡 A-2）；历史遗留的删除态对象仍不能再审批（409）', async () => {
    // 卡 A-2 起：pending 项目的删除入口返回 409，避免审批人收件箱里留一张永远批不了的单
    const projectId = await createProject(member, `IT删对象_${RUN}`);
    const approval = await submit(member, {
      type: 'project_founding',
      refId: projectId,
      approverId: owner.userId,
    });
    const blocked = await api(member.token)
      .del(`/projects/${projectId}`)
      .expect(409);
    expect(envelope<null>(blocked).message).toBe('项目正在审批中，暂不能删除');
    // 驳回后项目可正常删除，审批单留作历史
    await decide(owner, approval.id, 'rejected', '删除前先驳回').expect(200);
    await api(member.token).del(`/projects/${projectId}`).expect(200);

    // 「对象已删、审批单还在 pending」只可能来自 A-2 上线前的历史数据（或成果线），
    // 直接置删除态模拟：列表标 ref.deleted，decide 409，审批单保持 pending 且无通知
    const legacyProject = await createProject(member, `IT历史删除_${RUN}`);
    const legacyApproval = await submit(member, {
      type: 'project_founding',
      refId: legacyProject,
      approverId: owner.userId,
    });
    await prisma.project.update({
      where: { id: BigInt(legacyProject) },
      data: { deleted: 1 },
    });

    const item = pick(await list(owner, '?box=inbox'), legacyApproval.id);
    expect(item.ref).toMatchObject({
      deleted: true,
      title: `IT历史删除_${RUN}`,
    });
    const res = await decide(owner, legacyApproval.id, 'approved').expect(409);
    expect(envelope<null>(res).message).toBe('项目已删除，无法审批');
    expect(
      await prisma.approval.findUniqueOrThrow({
        where: { id: BigInt(legacyApproval.id) },
      }),
    ).toMatchObject({ status: 'pending', decidedAt: null });
    expect(await noticesTo(member, legacyApproval.id)).toHaveLength(0);
  });

  it('成果审批：结论落回 achievement；所属项目被删的成果不能提交（404）', async () => {
    const projectId = await createProject(member, `IT成果立项_${RUN}`);
    const achievementId = await createAchievement(
      member,
      projectId,
      `IT成果通过_${RUN}`,
    );
    const aid = BigInt(achievementId);
    expect(
      await prisma.achievement.findUnique({ where: { id: aid } }),
    ).toMatchObject({ approvalStatus: 'none' });

    const approval = await submit(member, {
      type: 'achievement_report',
      refId: achievementId,
      approverId: owner.userId,
    });
    expect(approval).toMatchObject({
      type: 'achievement_report',
      status: 'pending',
      ref: {
        type: 'achievement',
        id: achievementId,
        title: `IT成果通过_${RUN}`,
        projectId,
        deleted: false,
      },
    });
    expect(
      await prisma.achievement.findUnique({ where: { id: aid } }),
    ).toMatchObject({ approvalStatus: 'pending' });
    expect((await noticesTo(owner, approval.id))[0].title).toContain(
      '提交了成果《IT成果通过',
    );

    // 驳回：理由必填同样适用，结论落回成果
    const noReason = await decide(owner, approval.id, 'rejected').expect(400);
    expect(envelope<null>(noReason).message).toBe('驳回时必须填写理由');
    await decide(owner, approval.id, 'rejected', '材料不全').expect(200);
    expect(
      await prisma.achievement.findUnique({ where: { id: aid } }),
    ).toMatchObject({ approvalStatus: 'rejected' });

    // 所属项目被删除的成果：对用户来说就是「成果不存在」
    const orphanProject = await createProject(member, `IT孤儿成果_${RUN}`);
    const orphan = await createAchievement(
      member,
      orphanProject,
      `IT孤儿成果_${RUN}`,
    );
    await api(member.token).del(`/projects/${orphanProject}`).expect(200);
    const res = await api(member.token)
      .post('/approvals', {
        type: 'achievement_report',
        refId: orphan,
        approverId: owner.userId,
      })
      .expect(404);
    expect(envelope<null>(res).message).toBe('成果不存在');
    expect(
      await prisma.approval.count({
        where: { refType: 'achievement', refId: BigInt(orphan) },
      }),
    ).toBe(0);
  });

  it('列表 teamId 限定：只看该课题组的单、total 为筛选后条数；非本人所在组或非法值返回空页（Issue #139）', async () => {
    // 新用户同时在课题组 A、B，各提交一张单：不限定时发件箱里两张都在
    const dual = await registerUser(app, `${PREFIX}dual_${RUN}`);
    for (const team of [teamA, teamB]) {
      await api(dual.token)
        .post('/teams/join', { inviteCode: team.inviteCode })
        .expect(201);
    }
    const approverOf: Record<string, string> = {
      [teamA.id]: owner.userId,
      [teamB.id]: outsider.userId,
    };
    const createdIn: Record<string, ApprovalItem> = {};
    for (const team of [teamA, teamB]) {
      const projectId = await createProject(
        dual,
        `IT作用域${team.id}_${RUN}`,
        team.id,
      );
      createdIn[team.id] = await submit(dual, {
        type: 'project_founding',
        refId: projectId,
        approverId: approverOf[team.id],
      });
    }
    expect(await list(dual, '?box=outbox')).toMatchObject({ total: 2 });

    // 合法过滤：发件箱各自只剩本组的那张，total 是筛选后的条数
    for (const team of [teamA, teamB]) {
      const scoped = await list(dual, `?box=outbox&teamId=${team.id}`);
      expect(scoped).toMatchObject({ total: 1, page: 1, size: 20 });
      expect(scoped.list.map((row) => row.id)).toEqual([createdIn[team.id].id]);
      expect(scoped.list[0].team.id).toBe(team.id);
    }
    // 收件箱同理：outsider 只在课题组 B，限定 B 后看到 dual 提交的那张
    const outsiderInbox = await list(outsider, `?box=inbox&teamId=${teamB.id}`);
    expect(pick(outsiderInbox, createdIn[teamB.id].id).team.id).toBe(teamB.id);

    // 越权负例：owner 只在课题组 A，拿 B 的 teamId 查不到任何单；非法值与不存在的组同样空页
    expect(await list(owner, `?box=inbox&teamId=${teamB.id}`)).toEqual({
      list: [],
      total: 0,
      page: 1,
      size: 20,
    });
    for (const teamId of ['abc', '999999999999']) {
      expect(await list(dual, `?box=outbox&teamId=${teamId}`)).toEqual({
        list: [],
        total: 0,
        page: 1,
        size: 20,
      });
    }
  });
});
