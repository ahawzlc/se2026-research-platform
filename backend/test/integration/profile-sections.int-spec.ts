/**
 * 个人主页板块级展示开关真库集成（Issue #132，feature/profile-section-toggles-132）。
 *
 * 真库验证点（mock 单测覆盖不到的）：
 *   - 板块开关 PUT 落库、本人 GET /users/me 与 /profile-sections 读回；
 *   - 他人视角只返回开关为 1 的板块；switch off 的板块不返回；
 *   - 成果过滤口径：待审 / 驳回 / 已删成果、已删项目、解散组不出现，
 *     仅 none / approved 可见，不返回 contributionNote；
 *   - 参与足迹：activity_log 原始计数，仅统计未解散组（解散组流水排除）；
 *   - 可见范围档位判定沿用：private → 403、friends 非好友 → 403；
 *   - 本人视角始终返回三板块全量 + showSettings。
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

const PREFIX = `ps_${RUN}`;

interface User {
  token: string;
  userId: string;
  username: string;
}

interface ProfileSectionsBody {
  showSettings?: {
    teams: boolean;
    achievements: boolean;
    stats: boolean;
    /** 画像三档当前值（仅本人视角）：full / coarse / hidden */
    portrait: string;
  };
  teams?: Array<{ id: string; name: string; role: string; joinedAt: string }>;
  achievements?: {
    total: number;
    list: Array<{
      id: string;
      title: string;
      type: string;
      projectName: string;
      approvalStatus: string;
      createdAt: string;
    }>;
  };
  stats?: {
    totalEvents: number;
    activeDays: number;
    dimensions: Array<{ key: string; label: string; count: number }>;
    teams: Array<{ name: string; count: number }>;
  };
}

maybe('个人主页板块级展示开关真库集成（Issue #132）', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let alice: User;
  let bob: User;
  let team1Id = '';
  let team1Name = '';
  let team2Id = '';
  let project1Id = '';
  let project2Id = '';
  const createdAchievementIds: bigint[] = [];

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
    };
  }

  async function createTeam(
    name: string,
  ): Promise<{ id: string; inviteCode: string }> {
    const res = await api(alice.token).post('/teams', { name }).expect(201);
    const data = envelope<{ id: string; inviteCode: string }>(res).data;
    if (!data) throw new Error(`建组失败：${JSON.stringify(res.body)}`);
    return data;
  }

  async function createProject(teamId: string, name: string): Promise<string> {
    const res = await api(alice.token)
      .post('/projects', { teamId, name })
      .expect(201);
    const id = envelope<{ id: string }>(res).data?.id;
    if (!id) throw new Error(`建项目失败：${JSON.stringify(res.body)}`);
    return id;
  }

  async function createAchievement(
    projectId: string,
    title: string,
    extra: Record<string, unknown> = {},
  ): Promise<string> {
    const res = await api(alice.token)
      .post('/achievements', {
        projectId,
        type: 'paper',
        title,
        members: [{ userId: alice.userId, contributionNote: '敏感贡献备注' }],
        ...extra,
      })
      .expect(201);
    const id = envelope<{ id: string }>(res).data?.id;
    if (!id) throw new Error(`登记成果失败：${JSON.stringify(res.body)}`);
    createdAchievementIds.push(BigInt(id));
    return id;
  }

  async function purge(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { username: { startsWith: PREFIX } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    if (userIds.length === 0) return;
    const teams = await prisma.team.findMany({
      where: { ownerId: { in: userIds } },
      select: { id: true },
    });
    const teamIds = teams.map((t) => t.id);
    const projects = await prisma.project.findMany({
      where: { teamId: { in: teamIds } },
      select: { id: true },
    });
    const projectIds = projects.map((p) => p.id);
    const achievements = await prisma.achievement.findMany({
      where: { projectId: { in: projectIds } },
      select: { id: true },
    });
    const achievementIds = achievements.map((a) => a.id);
    const logs = await prisma.activityLog.findMany({
      where: {
        OR: [{ userId: { in: userIds } }, { teamId: { in: teamIds } }],
      },
      select: { id: true },
    });
    // activity_log 只增不改，清理测试数据时物理删除（按外键顺序）
    await prisma.$transaction(
      async (tx) => {
        if (logs.length > 0) {
          await tx.activityLog.deleteMany({
            where: { id: { in: logs.map((row) => row.id) } },
          });
        }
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
    alice = await registerUser(app, `${PREFIX}_alice`);
    bob = await registerUser(app, `${PREFIX}_bob`);

    const team1 = await createTeam(`${PREFIX}_组1`);
    team1Id = team1.id;
    team1Name = `${PREFIX}_组1`;
    project1Id = await createProject(team1Id, `${PREFIX}_项目1`);

    // 可见：none / approved
    await createAchievement(project1Id, `${PREFIX}_成果_none`);
    const approvedId = await createAchievement(
      project1Id,
      `${PREFIX}_成果_approved`,
    );
    await prisma.achievement.update({
      where: { id: BigInt(approvedId) },
      data: { approvalStatus: 'approved' },
    });

    // 不可见：pending / rejected / 已删除 / 项目已删除
    const pendingId = await createAchievement(
      project1Id,
      `${PREFIX}_成果_pending`,
    );
    await prisma.achievement.update({
      where: { id: BigInt(pendingId) },
      data: { approvalStatus: 'pending' },
    });
    const rejectedId = await createAchievement(
      project1Id,
      `${PREFIX}_成果_rejected`,
    );
    await prisma.achievement.update({
      where: { id: BigInt(rejectedId) },
      data: { approvalStatus: 'rejected' },
    });
    const deletedAchievementId = await createAchievement(
      project1Id,
      `${PREFIX}_成果_deleted`,
    );
    await prisma.achievement.update({
      where: { id: BigInt(deletedAchievementId) },
      data: { deleted: 1 },
    });

    const tempProjectId = await createProject(team1Id, `${PREFIX}_项目_已删`);
    await createAchievement(tempProjectId, `${PREFIX}_成果_项目已删`);
    await prisma.project.update({
      where: { id: BigInt(tempProjectId) },
      data: { deleted: 1 },
    });

    // 解散组中的成果与流水不出现
    const team2 = await createTeam(`${PREFIX}_组2`);
    team2Id = team2.id;
    project2Id = await createProject(team2Id, `${PREFIX}_项目2`);
    await createAchievement(project2Id, `${PREFIX}_成果_解散组`);
    await prisma.team.update({
      where: { id: BigInt(team2Id) },
      data: { deleted: 1 },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await purge();
    }
    await app.close();
  });

  it('本人视角：返回 showSettings + 三板块全量，且成果按口径过滤', async () => {
    const res = await api(alice.token)
      .get(`/users/${alice.userId}/profile-sections`)
      .expect(200);
    const data = envelope<ProfileSectionsBody>(res).data!;

    expect(data.showSettings).toEqual({
      teams: true,
      achievements: true,
      stats: true,
      portrait: 'full',
    });

    // 课题组：仅未解散组
    expect(data.teams?.map((t) => t.name)).toEqual([team1Name]);
    expect(data.teams?.[0]).toMatchObject({ role: 'owner' });

    // 成果：仅 none + approved，总数 2；不返回 contributionNote
    expect(data.achievements?.total).toBe(2);
    expect(data.achievements?.list.map((item) => item.title).sort()).toEqual(
      [`${PREFIX}_成果_approved`, `${PREFIX}_成果_none`].sort(),
    );
    for (const item of data.achievements?.list ?? []) {
      expect(item.projectName).toBe(`${PREFIX}_项目1`);
      expect(['none', 'approved']).toContain(item.approvalStatus);
    }
    expect(JSON.stringify(data)).not.toContain('敏感贡献备注');

    // 参与足迹：6 条团队 1 的 achievement_submit 流水；解散组那条不计
    expect(data.stats?.totalEvents).toBe(6);
    expect(data.stats?.activeDays).toBeGreaterThanOrEqual(1);
    expect(
      data.stats?.dimensions.find((dim) => dim.key === 'achievement')?.count,
    ).toBe(6);
    expect(data.stats?.dimensions).toHaveLength(6);
    expect(data.stats?.teams).toEqual([{ name: team1Name, count: 6 }]);
  });

  it('他人视角：开关 off 板块不返回，on 板块陌生人可见', async () => {
    await api(alice.token)
      .put('/users/me', { profileShowAchievements: 0 })
      .expect(200);

    const res = await api(bob.token)
      .get(`/users/${alice.userId}/profile-sections`)
      .expect(200);
    const data = envelope<ProfileSectionsBody>(res).data!;
    expect(data.showSettings).toBeUndefined();
    expect('achievements' in data).toBe(false);
    expect('teams' in data).toBe(true);
    expect('stats' in data).toBe(true);
    expect(data.teams).toHaveLength(1);
    expect(data.stats?.totalEvents).toBe(6);

    // 本人 /users/me 读回开关值
    const me = await api(alice.token).get('/users/me').expect(200);
    const meData = envelope<{ profileShowAchievements: number }>(me).data!;
    expect(meData.profileShowAchievements).toBe(0);
  });

  it('他人视角：三板块全关闭时不返回任何板块', async () => {
    await api(alice.token)
      .put('/users/me', {
        profileShowTeams: 0,
        profileShowAchievements: 0,
        profileShowStats: 0,
      })
      .expect(200);

    const res = await api(bob.token)
      .get(`/users/${alice.userId}/profile-sections`)
      .expect(200);
    const data = envelope<ProfileSectionsBody>(res).data!;
    expect(data).toEqual({});
  });

  it('本人视角：开关关闭时三板块仍全量返回，showSettings 反映当前值', async () => {
    const res = await api(alice.token)
      .get(`/users/${alice.userId}/profile-sections`)
      .expect(200);
    const data = envelope<ProfileSectionsBody>(res).data!;
    expect(data.showSettings).toEqual({
      teams: false,
      achievements: false,
      stats: false,
      portrait: 'full',
    });
    expect(data.teams).toHaveLength(1);
    expect(data.achievements?.total).toBe(2);
    expect(data.stats?.totalEvents).toBe(6);
  });

  it('可见范围档位判定沿用：private 403、friends 非好友 403', async () => {
    await api(alice.token)
      .put('/users/me', { profileVisibility: 'private' })
      .expect(200);
    await api(bob.token)
      .get(`/users/${alice.userId}/profile-sections`)
      .expect(403);

    await api(alice.token)
      .put('/users/me', { profileVisibility: 'friends' })
      .expect(200);
    await api(bob.token)
      .get(`/users/${alice.userId}/profile-sections`)
      .expect(403);

    // 恢复 public 并打开开关
    await api(alice.token)
      .put('/users/me', {
        profileVisibility: 'public',
        profileShowTeams: 1,
        profileShowAchievements: 1,
        profileShowStats: 1,
      })
      .expect(200);
    const res = await api(bob.token)
      .get(`/users/${alice.userId}/profile-sections`)
      .expect(200);
    expect(envelope<ProfileSectionsBody>(res).data?.teams).toHaveLength(1);
  });
});
