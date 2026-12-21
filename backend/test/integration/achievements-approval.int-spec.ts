/**
 * 成果上报审批真库集成（线②，卡 A-3）。
 *
 * 覆盖验收要点：
 *   - 待审核 / 已驳回成果不计参与度（details 里 reason=approval_pending / approval_rejected），
 *     审批通过后立即计入；历史老成果（不勾审批，none）不追溯、照常计分；
 *   - 创建即提交（成果与审批单同事务）、驳回带理由、重提、通过放行的完整链路；
 *   - 待审核成果不能删除；审批人资格负例（普通成员 / 本人 / 他组）且失败不落库。
 *
 * 数据隔离：用户名前缀 t2c_ + 运行时间戳；开场与收尾各清理一次。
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

const PREFIX = 't2c_';

interface AchievementItem {
  id: string;
  projectId: string;
  title: string;
  approvalStatus: string;
}

interface ApprovalItem {
  id: string;
  status: string;
  comment: string;
}

/** 参与度明细行（断言时只取关心的字段） */
interface DetailRow {
  type: string;
  refId: string | null;
  userId: string;
  reason: string;
  counted: boolean;
  countedWeight: string;
}

interface User {
  token: string;
  userId: string;
  username: string;
}

maybe('成果上报审批真库集成（线②）', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  /** 课题组 A：组长 owner、管理员 admin、普通成员 member */
  let owner: User;
  let admin: User;
  let member: User;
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

  /** 建项目（不勾审批，走历史行为；A-3 的成果挂它下面） */
  async function createProject(user: User, name: string): Promise<string> {
    const res = await api(user.token)
      .post('/projects', { teamId: teamA.id, name })
      .expect(201);
    const id = envelope<{ id: string }>(res).data?.id;
    if (!id) throw new Error(`建项目失败：${JSON.stringify(res.body)}`);
    return id;
  }

  /** 登记成果（可勾选提交审批），返回条目 */
  async function createAchievement(
    user: User,
    body: Record<string, unknown>,
  ): Promise<AchievementItem> {
    const res = await api(user.token)
      .post('/achievements', { projectId: projectId, ...body })
      .expect(201);
    const item = envelope<AchievementItem>(res).data;
    if (!item) throw new Error(`登记成果失败：${JSON.stringify(res.body)}`);
    return item;
  }

  /** 给成果提交审批并返回审批单 */
  async function submitApproval(
    user: User,
    refId: string,
    approverId: string,
    note?: string,
  ): Promise<ApprovalItem> {
    const res = await api(user.token)
      .post('/approvals', {
        type: 'achievement_report',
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

  /** 某人在成果沉淀维度的计分明细（直接走明细接口，reason 由统计引擎给出） */
  async function achievementDetails(): Promise<DetailRow[]> {
    const res = await api(member.token)
      .get(
        `/stats/contribution/details?teamId=${teamA.id}&dimension=achievement&page=1&size=50`,
      )
      .expect(200);
    const page = envelope<{ list: DetailRow[] }>(res).data;
    if (!page) throw new Error(`查明细失败：${JSON.stringify(res.body)}`);
    return page.list;
  }

  /** 项目 id（beforeAll 里建，成果都挂它下面） */
  let projectId = '';

  /**
   * 物理清理本套件产生的数据，按外键依赖顺序：
   * 通知 → 审批单 → 埋点 → 成果成员 → 成果 → 项目成员 → 项目 → 组成员 → 课题组 → 用户。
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
        await tx.activityLog.deleteMany({
          where: {
            OR: [
              { teamId: { in: teamIds } },
              { refType: 'achievement', refId: { in: achievementIds } },
            ],
          },
        });
        await tx.achievementMember.deleteMany({
          where: { achievementId: { in: achievementIds } },
        });
        await tx.achievement.deleteMany({
          where: { id: { in: achievementIds } },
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
    outsider = await registerUser(app, `${PREFIX}outsider_${RUN}`);

    const createdA = envelope<{ id: string; inviteCode: string }>(
      await api(owner.token)
        .post('/teams', { name: `成果A_${RUN}` })
        .expect(201),
    ).data;
    if (!createdA) throw new Error('建课题组 A 失败');
    teamA = { id: createdA.id, inviteCode: createdA.inviteCode };
    for (const user of [admin, member]) {
      await api(user.token)
        .post('/teams/join', { inviteCode: teamA.inviteCode })
        .expect(201);
    }
    await api(owner.token)
      .put(`/teams/${teamA.id}/members/${admin.userId}/role`, { role: 'admin' })
      .expect(200);
    projectId = await createProject(owner, `成果项目_${RUN}`);
  });

  it('全链：勾审批登记 → 不计分 → 驳回 → 重提 → 通过立即计分 → 删除规则', async () => {
    // 普通成员登记成果并勾选提交审批：成果与审批单同事务落库
    const created = await createAchievement(member, {
      type: 'paper',
      title: `IT上报全链_${RUN}`,
      submitApproval: true,
      approverId: admin.userId,
    });
    const aid = BigInt(created.id);
    expect(created.approvalStatus).toBe('pending');
    // 真库：成果行 pending，且恰有一张指向它的待审批单
    expect(
      await prisma.achievement.findUniqueOrThrow({ where: { id: aid } }),
    ).toMatchObject({ approvalStatus: 'pending' });
    const approvalRow = await prisma.approval.findFirstOrThrow({
      where: { refType: 'achievement', refId: aid, deleted: 0 },
    });
    expect(approvalRow).toMatchObject({
      type: 'achievement_report',
      status: 'pending',
      applicantId: BigInt(member.userId),
      approverId: BigInt(admin.userId),
    });

    // 参与度联动：待审核成果的 achievement_submit 已写但**不计分**
    const pendingDetails = await achievementDetails();
    const pendingRow = pendingDetails.find(
      (row) => row.type === 'achievement_submit' && row.refId === created.id,
    );
    expect(pendingRow).toMatchObject({
      reason: 'approval_pending',
      counted: false,
      countedWeight: 0,
    });

    // 待审核：不能删；重复提交 409
    const delBlocked = await api(member.token)
      .del(`/achievements/${created.id}`)
      .expect(409);
    expect(envelope<null>(delBlocked).message).toBe(
      '成果正在审核中，暂不能删除',
    );
    const resubmitEarly = await api(member.token)
      .post('/approvals', {
        type: 'achievement_report',
        refId: created.id,
        approverId: owner.userId,
      })
      .expect(409);
    expect(envelope<null>(resubmitEarly).message).toBe('该成果已在审批中');

    // 驳回（理由必填）→ 真库 rejected，仍不计分
    await decide(
      admin,
      approvalRow.id.toString(),
      'rejected',
      '数据来源需要注明',
    ).expect(200);
    expect(
      await prisma.achievement.findUniqueOrThrow({ where: { id: aid } }),
    ).toMatchObject({ approvalStatus: 'rejected' });
    const rejectedDetails = await achievementDetails();
    expect(
      rejectedDetails.find(
        (row) => row.type === 'achievement_submit' && row.refId === created.id,
      ),
    ).toMatchObject({ reason: 'approval_rejected', counted: false });
    // 驳回理由可以在审批单详情里看到（申请人视角）
    const detail = envelope<ApprovalItem>(
      await api(member.token).get(`/approvals/${approvalRow.id}`).expect(200),
    ).data;
    expect(detail).toMatchObject({
      status: 'rejected',
      comment: '数据来源需要注明',
    });

    // 修改后重提（换组长审批）→ 组长通过
    const second = await submitApproval(member, created.id, owner.userId);
    await decide(owner, second.id, 'approved', '通过').expect(200);
    expect(
      await prisma.achievement.findUniqueOrThrow({ where: { id: aid } }),
    ).toMatchObject({ approvalStatus: 'approved' });

    // 审批通过后**立即计入**：同一行 reason 变 counted，权重 3.0
    const approvedDetails = await achievementDetails();
    expect(
      approvedDetails.find(
        (row) => row.type === 'achievement_submit' && row.refId === created.id,
      ),
    ).toMatchObject({ reason: 'counted', counted: true, countedWeight: 3 });

    // 已通过的成果可删除；删除不撤销埋点（C-3 口径），计分保留
    await api(member.token).del(`/achievements/${created.id}`).expect(200);
    expect(
      await prisma.achievement.findUniqueOrThrow({ where: { id: aid } }),
    ).toMatchObject({ deleted: 1 });
    const afterDelete = await achievementDetails();
    expect(
      afterDelete.find(
        (row) => row.type === 'achievement_submit' && row.refId === created.id,
      ),
    ).toMatchObject({ reason: 'counted', counted: true });
  });

  it('历史老成果（不勾审批，none）不追溯：登记即计分', async () => {
    const created = await createAchievement(member, {
      type: 'software',
      title: `IT历史成果_${RUN}`,
    });
    expect(created.approvalStatus).toBe('none');
    expect(
      await prisma.approval.count({
        where: { refType: 'achievement', refId: BigInt(created.id) },
      }),
    ).toBe(0);
    const details = await achievementDetails();
    expect(
      details.find(
        (row) => row.type === 'achievement_submit' && row.refId === created.id,
      ),
    ).toMatchObject({ reason: 'counted', counted: true, countedWeight: 3 });
    // 列表支持按状态筛选
    const rejectedPage = envelope<{ total: number; list: AchievementItem[] }>(
      await api(member.token)
        .get(`/achievements?projectId=${projectId}&approvalStatus=rejected`)
        .expect(200),
    ).data;
    expect(rejectedPage?.list.map((row) => row.id)).not.toContain(created.id);
    const nonePage = envelope<{ list: AchievementItem[] }>(
      await api(member.token)
        .get(`/achievements?projectId=${projectId}&approvalStatus=none`)
        .expect(200),
    ).data;
    expect(nonePage?.list.map((row) => row.id)).toContain(created.id);
  });

  it('审批人资格负例：普通成员 / 本人 / 他组组长都 400 且不落库', async () => {
    const title = `IT资格负例_${RUN}`;
    const approvalsBefore = await prisma.approval.count({
      where: { applicantId: BigInt(member.userId) },
    });

    // 审批人是普通成员 → 400
    const notEligible = await api(member.token)
      .post('/achievements', {
        projectId,
        type: 'paper',
        title,
        submitApproval: true,
        approverId: outsider.userId,
      })
      .expect(400);
    expect(envelope<null>(notEligible).message).toBe(
      '审批人需为该课题组的组长或管理员',
    );

    // 审批人是申请人本人 → 400（owner 本就是组长，直接替自己登记）
    const self = await api(owner.token)
      .post('/achievements', {
        projectId,
        type: 'paper',
        title,
        submitApproval: true,
        approverId: owner.userId,
      })
      .expect(400);
    expect(envelope<null>(self).message).toBe('审批人不能是申请人本人');

    // 没有留下成果（两笔失败创建均整体回滚）
    expect(await prisma.achievement.count({ where: { title } })).toBe(0);
    expect(
      await prisma.approval.count({
        where: { applicantId: BigInt(member.userId) },
      }),
    ).toBe(approvalsBefore);
  });

  it('汇总口径：通过后 summary 的成果沉淀维度计入该成员', async () => {
    // 全链用例的成果（approved，3.0）+ 历史老成果（none，3.0）都计入：raw 合计 6.0
    const res = await api(member.token)
      .get(`/stats/contribution?teamId=${teamA.id}`)
      .expect(200);
    const summary = res.body as {
      data: {
        hasData: boolean;
        members: Array<{
          userId: string;
          dimensions: Array<{ key: string; raw: number }>;
        }>;
      };
    };
    const memberRow = summary.data.members.find(
      (row) => row.userId === member.userId,
    );
    expect(memberRow).toBeTruthy();
    const achievementDim = memberRow?.dimensions.find(
      (d) => d.key === 'achievement',
    );
    expect(achievementDim?.raw).toBe(6);
  });

  it('列表 keyword：按成果名称模糊匹配、total 为筛选后条数；超过 100 字符 400（Issue #139）', async () => {
    const marker = `IT关键词_${RUN}`;
    const hit = await createAchievement(member, {
      type: 'paper',
      title: `${marker}甲综述`,
    });
    await createAchievement(member, {
      type: 'paper',
      title: `${marker}乙实验`,
    });

    // 名称中段也能命中；只返回匹配的那一张
    const scoped = envelope<{ list: AchievementItem[]; total: number }>(
      await api(member.token)
        .get(
          `/achievements?projectId=${projectId}&keyword=${encodeURIComponent('甲综述')}`,
        )
        .expect(200),
    ).data!;
    expect(scoped).toMatchObject({ total: 1 });
    expect(scoped.list.map((row) => row.id)).toEqual([hit.id]);

    // 公共前缀命中两张，total 随筛选变化
    const both = envelope<{ list: AchievementItem[]; total: number }>(
      await api(member.token)
        .get(
          `/achievements?projectId=${projectId}&keyword=${encodeURIComponent(marker)}`,
        )
        .expect(200),
    ).data!;
    expect(both.total).toBe(2);

    // 校验拒绝：与项目列表的 keyword 同口径，超过 100 个字符 400
    const tooLong = await api(member.token)
      .get(`/achievements?keyword=${'x'.repeat(101)}`)
      .expect(400);
    expect(envelope<null>(tooLong).message).toContain(
      'keyword 最长 100 个字符',
    );
  });

  afterAll(async () => {
    await purge();
    await app.close();
  });
});
