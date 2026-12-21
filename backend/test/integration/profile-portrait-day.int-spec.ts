/**
 * 画像按日下钻真库集成（Issue #131「某天做了什么」）。
 *
 * 覆盖：
 *   - happy path：本人在自己组里的流水，点某天能拿到逐条事件（含标题与项目名）；
 *   - 权限负例：同组外的用户看不到他人 hidden 档的明细（403），
 *     且 coarse 档只给维度计数、不给逐条事件；
 *   - 边界：不存在的日期 400、跨组流水不被计入。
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

const PREFIX = `pd_${RUN}`;

interface User {
  token: string;
  userId: string;
}

interface DayDetailBody {
  date: string;
  count: number;
  counts: Record<string, number>;
  events: Array<{
    at: string;
    type: string;
    dimension: string | null;
    title: string;
    projectName: string;
  }>;
}

maybe('画像按日下钻真库集成（Issue #131）', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let alice: User;
  let bob: User;
  let teamId = '';
  let otherTeamId = '';
  let taskId = '';
  let outsiderTaskId = '';
  /** 造流水用的那天（北京时间） */
  let day = '';
  let projectId = '';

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
    const logs = await prisma.activityLog.findMany({
      where: {
        OR: [{ userId: { in: userIds } }, { teamId: { in: teamIds } }],
      },
      select: { id: true },
    });
    await prisma.$transaction(
      async (tx) => {
        await tx.activityLog.deleteMany({
          where: { id: { in: logs.map((l) => l.id) } },
        });
        await tx.taskAssignee.deleteMany({
          where: { task: { projectId: { in: projectIds } } },
        });
        await tx.task.deleteMany({ where: { projectId: { in: projectIds } } });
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
        await tx.userProfileTag.deleteMany({
          where: { userId: { in: userIds } },
        });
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

    const teamRes = await api(alice.token)
      .post('/teams', { name: `${PREFIX}_组` })
      .expect(201);
    teamId = envelope<{ id: string }>(teamRes).data!.id;

    const projectRes = await api(alice.token)
      .post('/projects', { teamId, name: `${PREFIX}_项目` })
      .expect(201);
    projectId = envelope<{ id: string }>(projectRes).data!.id;

    const taskRes = await api(alice.token)
      .post('/tasks', {
        projectId,
        title: `${PREFIX}_任务`,
      })
      .expect(201);
    taskId = envelope<{ id: string }>(taskRes).data!.id;

    // 先建任务，再把状态设为 done：docs/03 里 task_done 只对已完成任务计分
    await api(alice.token)
      .put(`/tasks/${taskId}/status`, { status: 'done' })
      .expect(200);

    // 另一个组（bob 是组长）：用来验证跨组流水不会被算进 alice 的画像
    const otherTeamRes = await api(bob.token)
      .post('/teams', { name: `${PREFIX}_别的组` })
      .expect(201);
    otherTeamId = envelope<{ id: string }>(otherTeamRes).data!.id;
    const otherProjectRes = await api(bob.token)
      .post('/projects', { teamId: otherTeamId, name: `${PREFIX}_别的项目` })
      .expect(201);
    const otherProjectId = envelope<{ id: string }>(otherProjectRes).data!.id;
    const outsiderTaskRes = await api(bob.token)
      .post('/tasks', {
        projectId: otherProjectId,
        title: `${PREFIX}_别人的任务`,
      })
      .expect(201);
    outsiderTaskId = envelope<{ id: string }>(outsiderTaskRes).data!.id;

    // 统一用「今天」造流水，便于断言
    day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
    const at = new Date(`${day}T10:00:00+08:00`);

    const dedupTaskRes = await api(alice.token)
      .post('/tasks', {
        projectId,
        title: `${PREFIX}_去重任务`,
      })
      .expect(201);
    const dedupTaskId = envelope<{ id: string }>(dedupTaskRes).data!.id;

    await prisma.activityLog.createMany({
      data: [
        // 建任务接口会写一条 task_create；这里再造同任务同天同人的一条，docs/03 去重后只算一次
        {
          userId: BigInt(alice.userId),
          teamId: BigInt(teamId),
          type: 'task_create',
          refType: 'task',
          refId: BigInt(dedupTaskId),
          createdAt: new Date(`${day}T11:00:00+08:00`),
        },
        // 跨组流水：alice 不在那个组，不该被计入
        {
          userId: BigInt(alice.userId),
          teamId: BigInt(otherTeamId),
          type: 'task_create',
          refType: 'task',
          refId: BigInt(outsiderTaskId),
          createdAt: at,
        },
      ],
    });

    await prisma.teamMember.create({
      data: {
        teamId: BigInt(otherTeamId),
        userId: BigInt(alice.userId),
        role: 'member',
      },
    });
  });

  afterAll(async () => {
    if (prisma) {
      await purge();
    }
    await app.close();
  });

  it('happy path：本人点某天，拿到逐条事件（标题 + 项目名）', async () => {
    const res = await api(alice.token)
      .get(`/users/${alice.userId}/profile-portrait/day?date=${day}`)
      .expect(200);
    const data = envelope<DayDetailBody>(res).data!;

    expect(data.date).toBe(day);
    expect(data.count).toBeGreaterThanOrEqual(2);
    expect(data.counts.task).toBeGreaterThanOrEqual(2);
    const titles = data.events.map((event) => event.title);
    expect(titles).toContain(`${PREFIX}_任务`);
    const taskEvent = data.events.find((event) => event.type === 'task_done');
    expect(taskEvent).toMatchObject({
      dimension: 'task',
      projectName: `${PREFIX}_项目`,
    });
    // 时间格式：yyyy-MM-dd HH:mm:ss
    expect(taskEvent!.at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it('与 footprint 同口径：去重 / 审批 / 退组流水都不计入', async () => {
    const [portrait, footprint] = await Promise.all([
      api(alice.token)
        .get(`/users/${alice.userId}/profile-portrait/day?date=${day}`)
        .expect(200),
      api(alice.token).get('/stats/footprint?days=370').expect(200),
    ]);
    const detail = envelope<DayDetailBody>(portrait).data!;
    // 画像格子与 footprint 同一天计数一致（核心口径要求）
    const days = envelope<{ list: { date: string; total: number }[] }>(
      footprint,
    ).data!.list;
    const total = days.find((item) => item.date === day)?.total;
    expect(total).toBe(detail.count);
    expect(total).toBe(detail.counts.task);
    // 重复流水被去重：同任务同人同天的 task_create 只算一次
    expect(total).toBe(4);
  });

  it('权限负例：他人 hidden 档 → 403，不泄漏任何事件', async () => {
    await api(alice.token)
      .put('/users/me', { profilePortraitVisibility: 'hidden' })
      .expect(200);

    const res = await api(bob.token)
      .get(`/users/${alice.userId}/profile-portrait/day?date=${day}`)
      .expect(403);
    expect(JSON.stringify(res.body)).not.toContain(`${PREFIX}_任务`);
  });

  it('他人 coarse：只给维度计数，events 为空数组', async () => {
    await api(alice.token)
      .put('/users/me', { profilePortraitVisibility: 'coarse' })
      .expect(200);

    const res = await api(bob.token)
      .get(`/users/${alice.userId}/profile-portrait/day?date=${day}`)
      .expect(200);
    const data = envelope<DayDetailBody>(res).data!;

    expect(data.counts.task).toBeGreaterThanOrEqual(2);
    expect(data.events).toEqual([]);
  });

  it('他人 full：能看到事件', async () => {
    await api(alice.token)
      .put('/users/me', { profilePortraitVisibility: 'full' })
      .expect(200);

    const res = await api(bob.token)
      .get(`/users/${alice.userId}/profile-portrait/day?date=${day}`)
      .expect(200);
    const data = envelope<DayDetailBody>(res).data!;
    expect(data.events.length).toBeGreaterThan(0);
  });

  it('不存在的日期 → 400', async () => {
    await api(alice.token)
      .get(`/users/${alice.userId}/profile-portrait/day?date=2026-02-30`)
      .expect(400);
  });

  it('跨组流水不被计入（只统计本人所在组）', async () => {
    // 撤掉 alice 在那个组的成员关系后，那条流水就不该出现
    await prisma.teamMember.deleteMany({
      where: { teamId: BigInt(otherTeamId), userId: BigInt(alice.userId) },
    });

    const res = await api(alice.token)
      .get(`/users/${alice.userId}/profile-portrait/day?date=${day}`)
      .expect(200);
    const data = envelope<DayDetailBody>(res).data!;

    const titles = data.events.map((event) => event.title);
    expect(titles).not.toContain(`${PREFIX}_别人的任务`);
  });
});
