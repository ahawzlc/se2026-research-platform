/**
 * 课题组退出、转让组长、单人解散与移除成员真库集成测试（Issue #77）。
 *
 * 真库验证点（mock 单测覆盖不到的）：
 *   - SELECT ... FOR UPDATE 锁行在真实 MySQL 8 下语法与行为正常；
 *   - 退出课题组后 team_member 逻辑删除，立即失去本组访问权限（403）；
 *   - 退出后凭原邀请码重入复用原行（受 uk_team_member 约束，不插第二行）；
 *   - 组长多人退出被 409 拦截；转让组长后 team.owner_id 与双方角色原子切换且原组长可退出；
 *   - 组长移除成员与越权负例；
 *   - 仅剩组长本人退出自动解散课题组，旧邀请码失效（404）。
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createIntegrationApp, envelope, maybe, RUN } from './setup';

const PREFIX = `tleave_${RUN}`;

interface AuthUser {
  id: string;
  token: string;
}

maybe('课题组退出与成员管理真库集成（Issue #77）', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  let owner: AuthUser;
  let memberA: AuthUser;
  let memberB: AuthUser;
  let teamId = '';
  let inviteCode = '';

  async function registerUser(
    suffix: string,
    nickname: string,
  ): Promise<AuthUser> {
    const username = `${PREFIX}_${suffix}`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        username,
        password: 'Passw0rd!2026',
        nickname,
      })
      .expect(201);
    const body = envelope<{ token: string; user: { id: string } }>(res);
    return { id: body.data!.user.id, token: body.data!.token };
  }

  beforeAll(async () => {
    app = await createIntegrationApp();
    prisma = app.get(PrismaService);
    owner = await registerUser('owner', '组长甲');
    memberA = await registerUser('ma', '成员乙');
    memberB = await registerUser('mb', '成员丙');
  });

  afterAll(async () => {
    if (prisma) {
      const users = await prisma.user.findMany({
        where: { username: { startsWith: `${PREFIX}_` } },
        select: { id: true },
      });
      const userIds = users.map((u) => u.id);
      if (userIds.length > 0) {
        const teams = await prisma.team.findMany({
          where: { ownerId: { in: userIds } },
          select: { id: true },
        });
        const teamIds = teams.map((t) => t.id);
        await prisma.teamMember.deleteMany({
          where: {
            OR: [
              { userId: { in: userIds } },
              ...(teamIds.length > 0 ? [{ teamId: { in: teamIds } }] : []),
            ],
          },
        });
        if (teamIds.length > 0) {
          await prisma.team.deleteMany({ where: { id: { in: teamIds } } });
        }
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    }
    await app.close();
  });

  it('建组并邀请两名成员加入', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: `${PREFIX}_组` })
      .expect(201);
    const body = envelope<{ id: string; inviteCode: string }>(created);
    teamId = body.data!.id;
    inviteCode = body.data!.inviteCode;

    await request(app.getHttpServer())
      .post('/api/v1/teams/join')
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({ inviteCode })
      .expect(201);
    await request(app.getHttpServer())
      .post('/api/v1/teams/join')
      .set('Authorization', `Bearer ${memberB.token}`)
      .send({ inviteCode })
      .expect(201);
  });

  it('组长可回查邀请码，非组长被 403 拦截（Issue #92）', async () => {
    const ownerRes = await request(app.getHttpServer())
      .get(`/api/v1/teams/${teamId}/invite-code`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(envelope<{ inviteCode: string }>(ownerRes).data).toEqual({
      inviteCode,
    });

    // 普通成员（memberA 此时仍是成员）不是组长
    await request(app.getHttpServer())
      .get(`/api/v1/teams/${teamId}/invite-code`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .expect(403);

    // 课题组不存在
    await request(app.getHttpServer())
      .get('/api/v1/teams/999999999/invite-code')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(404);
  });

  it('普通成员退出后立即失去访问权限，且重入时复用原行不插第二行', async () => {
    const leaveRes = await request(app.getHttpServer())
      .post(`/api/v1/teams/${teamId}/leave`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .expect(200);
    expect(
      envelope<{ left: boolean; dissolved: boolean }>(leaveRes).data,
    ).toEqual({
      left: true,
      dissolved: false,
    });

    // 退出后立刻失去成员列表访问权
    await request(app.getHttpServer())
      .get(`/api/v1/teams/${teamId}/members`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .expect(403);

    // 凭原邀请码重新加入，库里仍只有一行（uk_team_member 复用）
    await request(app.getHttpServer())
      .post('/api/v1/teams/join')
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({ inviteCode })
      .expect(201);

    const rowCount = await prisma.teamMember.count({
      where: { teamId: BigInt(teamId), userId: BigInt(memberA.id) },
    });
    expect(rowCount).toBe(1);
  });

  it('非组长尝试移除或转让被 403 拦截；组长可移除其他成员', async () => {
    await request(app.getHttpServer())
      .delete(`/api/v1/teams/${teamId}/members/${memberB.id}`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .expect(403);

    await request(app.getHttpServer())
      .put(`/api/v1/teams/${teamId}/owner`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .send({ newOwnerUserId: memberB.id })
      .expect(403);

    const removed = await request(app.getHttpServer())
      .delete(`/api/v1/teams/${teamId}/members/${memberB.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(envelope<{ removed: boolean }>(removed).data).toEqual({
      removed: true,
    });

    await request(app.getHttpServer())
      .get(`/api/v1/teams/${teamId}/members`)
      .set('Authorization', `Bearer ${memberB.token}`)
      .expect(403);
  });

  it('组长多人时退出被 409 拦截；转让给成员 A 后原组长降为 admin 并可退出', async () => {
    const blocked = await request(app.getHttpServer())
      .post(`/api/v1/teams/${teamId}/leave`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(409);
    expect(envelope<null>(blocked).code).toBe(409);

    const transferred = await request(app.getHttpServer())
      .put(`/api/v1/teams/${teamId}/owner`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ newOwnerUserId: memberA.id })
      .expect(200);
    expect(
      envelope<{ userId: string; role: string }>(transferred).data,
    ).toMatchObject({
      userId: memberA.id,
      role: 'owner',
    });

    // 真库核验 team.ownerId 与原组长角色
    const teamRow = await prisma.team.findUnique({
      where: { id: BigInt(teamId) },
    });
    expect(teamRow?.ownerId).toBe(BigInt(memberA.id));
    const oldOwnerRow = await prisma.teamMember.findFirst({
      where: { teamId: BigInt(teamId), userId: BigInt(owner.id), deleted: 0 },
    });
    expect(oldOwnerRow?.role).toBe('admin');

    // 原组长现在可以正常退出
    const oldLeave = await request(app.getHttpServer())
      .post(`/api/v1/teams/${teamId}/leave`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    expect(
      envelope<{ left: boolean; dissolved: boolean }>(oldLeave).data,
    ).toEqual({
      left: true,
      dissolved: false,
    });
  });

  it('仅剩新组长一人时退出自动解散课题组，旧邀请码失效（404）', async () => {
    const dissolved = await request(app.getHttpServer())
      .post(`/api/v1/teams/${teamId}/leave`)
      .set('Authorization', `Bearer ${memberA.token}`)
      .expect(200);
    expect(
      envelope<{ left: boolean; dissolved: boolean }>(dissolved).data,
    ).toEqual({
      left: true,
      dissolved: true,
    });

    const teamRow = await prisma.team.findUnique({
      where: { id: BigInt(teamId) },
    });
    expect(teamRow?.deleted).toBe(1);

    // 旧邀请码已失效
    await request(app.getHttpServer())
      .post('/api/v1/teams/join')
      .set('Authorization', `Bearer ${memberB.token}`)
      .send({ inviteCode })
      .expect(404);
  });
});
