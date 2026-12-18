/** #128：复用既有项目关联字段的真实 HTTP/MySQL 回归。 */
import type { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { App } from 'supertest/types';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import type {
  LiteratureItem,
  PageData,
} from '../../src/literatures/literatures.service';
import {
  createIntegrationApp,
  envelope,
  maybe,
  registerUser,
  RUN,
} from './setup';

maybe('#128 文献项目分类真库集成', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: Awaited<ReturnType<typeof registerUser>>;
  let outsider: Awaited<ReturnType<typeof registerUser>>;
  let teamId: bigint;
  let outsideTeamId: bigint;
  let projectA: bigint;
  let projectB: bigint;
  let outsideProject: bigint;
  const userIds: bigint[] = [];
  const teamIds: bigint[] = [];
  let happyId: string;

  beforeAll(async () => {
    app = await createIntegrationApp();
    prisma = app.get(PrismaService);
    for (const job of app.get(SchedulerRegistry).getCronJobs().values())
      await job.stop();
    owner = await registerUser(app, `lp128_owner_${RUN}`);
    userIds.push(BigInt(owner.userId));
    outsider = await registerUser(app, `lp128_out_${RUN}`);
    userIds.push(BigInt(outsider.userId));
    for (const [index, account] of [owner, outsider].entries()) {
      const team = await prisma.team.create({
        data: {
          name: `lp128_${RUN}_${index}`,
          ownerId: BigInt(account.userId),
          inviteCode: `lp128_${RUN}_${index}`,
        },
      });
      teamIds.push(team.id);
      await prisma.teamMember.create({
        data: {
          teamId: team.id,
          userId: BigInt(account.userId),
          role: 'owner',
        },
      });
    }
    [teamId, outsideTeamId] = teamIds;
    projectA = (
      await prisma.project.create({ data: { teamId, name: `lp128_A_${RUN}` } })
    ).id;
    projectB = (
      await prisma.project.create({ data: { teamId, name: `lp128_B_${RUN}` } })
    ).id;
    outsideProject = (
      await prisma.project.create({
        data: { teamId: outsideTeamId, name: `lp128_out_${RUN}` },
      })
    ).id;
  });

  afterAll(async () => {
    try {
      if (prisma && userIds.length > 0) {
        const rows = await prisma.literature.findMany({
          where: { teamId: { in: teamIds } },
          select: { id: true },
        });
        await prisma.literatureTag.deleteMany({
          where: { literatureId: { in: rows.map((row) => row.id) } },
        });
        await prisma.activityLog.deleteMany({
          where: { teamId: { in: teamIds } },
        });
        await prisma.literature.deleteMany({
          where: { teamId: { in: teamIds } },
        });
        await prisma.project.deleteMany({ where: { teamId: { in: teamIds } } });
        await prisma.teamMember.deleteMany({
          where: { teamId: { in: teamIds } },
        });
        await prisma.team.deleteMany({ where: { id: { in: teamIds } } });
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } finally {
      if (app) await app.close();
    }
  });

  async function list(projectId: bigint, token = owner.token, page = 1) {
    const response = await request(app.getHttpServer())
      .get('/api/v1/literatures')
      .set('Authorization', `Bearer ${token}`)
      .query({ projectId: projectId.toString(), page, size: 10 })
      .expect(200);
    return envelope<PageData<LiteratureItem>>(response).data!;
  }

  it('登记选择项目、修改为另一项目、清空为通用文献，项目列表和计数同步', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/literatures')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        teamId: teamId.toString(),
        projectId: projectA.toString(),
        title: `lp128_happy_${RUN}`,
        sourceUrl: 'https://example.com/paper',
        tags: ['综述'],
      })
      .expect(201);
    const literature = envelope<LiteratureItem>(created).data!;
    happyId = literature.id;
    expect(literature.projectId).toBe(projectA.toString());
    expect(await list(projectA)).toMatchObject({
      total: 1,
      list: [{ id: happyId }],
    });
    const moved = await request(app.getHttpServer())
      .put(`/api/v1/literatures/${happyId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ projectId: projectB.toString() })
      .expect(200);
    expect(envelope<LiteratureItem>(moved).data?.projectId).toBe(
      projectB.toString(),
    );
    expect((await list(projectA)).total).toBe(0);
    expect((await list(projectB)).total).toBe(1);
    const cleared = await request(app.getHttpServer())
      .put(`/api/v1/literatures/${happyId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ projectId: '' })
      .expect(200);
    expect(envelope<LiteratureItem>(cleared).data?.projectId).toBe('');
    expect((await list(projectB)).total).toBe(0);
  });

  it('12篇文献跨两页无遗漏，排除其它项目、通用文献及软删文献；组合过滤正确', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 12; index++) {
      const row = await prisma.literature.create({
        data: {
          teamId,
          projectId: projectA,
          uploaderId: BigInt(owner.userId),
          title: `lp128_page_${index}`,
          sourceUrl: 'https://example.com/paper',
          readStatus: index % 2 ? 'reading' : 'unread',
          createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, index)),
          tags: { create: { tag: index % 2 ? '实验' : '综述' } },
        },
      });
      ids.push(row.id.toString());
    }
    await prisma.literature.createMany({
      data: [
        {
          teamId,
          projectId: projectB,
          uploaderId: BigInt(owner.userId),
          title: '其它项目',
        },
        {
          teamId,
          projectId: projectA,
          uploaderId: BigInt(owner.userId),
          title: '已删除文献',
          deleted: 1,
        },
      ],
    });
    const first = await list(projectA);
    const second = await list(projectA, owner.token, 2);
    expect(first.total).toBe(12);
    expect(second.total).toBe(12);
    expect(first.list).toHaveLength(10);
    expect(second.list).toHaveLength(2);
    expect([...first.list, ...second.list].map((row) => row.id).sort()).toEqual(
      ids.sort(),
    );
    const filtered = await request(app.getHttpServer())
      .get('/api/v1/literatures')
      .set('Authorization', `Bearer ${owner.token}`)
      .query({
        projectId: projectA.toString(),
        tag: '综述',
        readStatus: 'unread',
        keyword: 'lp128_page_',
      })
      .expect(200);
    expect(envelope<PageData<LiteratureItem>>(filtered).data?.total).toBe(6);
    const detail = await request(app.getHttpServer())
      .get(`/api/v1/literatures/${second.list[1].id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(envelope<LiteratureItem>(detail).data?.projectId).toBe(
      projectA.toString(),
    );
  });

  it('跨组列表为空，详情/编辑403，不能把文献关联到组外项目', async () => {
    expect(await list(projectA, outsider.token)).toMatchObject({
      total: 0,
      list: [],
    });
    expect(await list(outsideProject)).toMatchObject({ total: 0, list: [] });
    await request(app.getHttpServer())
      .get(`/api/v1/literatures/${happyId}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .put(`/api/v1/literatures/${happyId}`)
      .set('Authorization', `Bearer ${outsider.token}`)
      .send({ title: '越权修改' })
      .expect(403);
    await request(app.getHttpServer())
      .put(`/api/v1/literatures/${happyId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ projectId: outsideProject.toString() })
      .expect(400);
    expect(
      (
        await prisma.literature.findUniqueOrThrow({
          where: { id: BigInt(happyId) },
        })
      ).projectId,
    ).toBeNull();
  });
});
