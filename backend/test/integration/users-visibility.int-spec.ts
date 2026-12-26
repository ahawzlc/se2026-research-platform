/**
 * 用户主页无关查看者字段收敛真库集成测试（Issue #79，IDOR 修复）。
 *
 * 真库验证点（mock 单测覆盖不到的）：
 *   - 陌生登录用户经自增 id 与 UID 两条路径都拿不到 bio / createdAt；
 *   - 好友（friendship accepted）与同有效课题组成员拿得到完整资料；
 *   - 共享组被解散（team.deleted=1）后不再算同组，回落到精简字段；
 *   - private / friends 档 403 口径不回退；
 *   - 本人视角完整（含 username）。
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

const PREFIX = `idor_${RUN}`;

maybe('用户主页无关查看者字段收敛（Issue #79）', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  let alice: { token: string; userId: string };
  let bob: { token: string; userId: string }; // 与 alice 无任何关系
  let carol: { token: string; userId: string }; // 与 alice 同组
  let teamId = '';
  const BIO = '这是目标用户的私人简介';

  beforeAll(async () => {
    app = await createIntegrationApp();
    prisma = app.get(PrismaService);
    alice = await registerUser(app, `${PREFIX}_alice`);
    bob = await registerUser(app, `${PREFIX}_bob`);
    carol = await registerUser(app, `${PREFIX}_carol`);

    // alice 写入 bio（默认可见范围 public）
    await request(app.getHttpServer())
      .put('/api/v1/users/me')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ bio: BIO })
      .expect(200);

    // alice 建组，carol 凭邀请码入组（bob 保持无关系）
    const created = await request(app.getHttpServer())
      .post('/api/v1/teams')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ name: `${PREFIX}_组` })
      .expect(201);
    teamId = envelope<{ id: string; inviteCode: string }>(created).data!.id;
    const inviteCode = envelope<{ inviteCode: string }>(created).data!
      .inviteCode;
    await request(app.getHttpServer())
      .post('/api/v1/teams/join')
      .set('Authorization', `Bearer ${carol.token}`)
      .send({ inviteCode })
      .expect(201);
  });

  afterAll(async () => {
    if (prisma) {
      const users = await prisma.user.findMany({
        where: { username: { startsWith: `${PREFIX}_` } },
        select: { id: true },
      });
      const userIds = users.map((u) => u.id);
      if (userIds.length > 0) {
        await prisma.friendship.deleteMany({
          where: {
            OR: [
              { requesterId: { in: userIds } },
              { addresseeId: { in: userIds } },
            ],
          },
        });
        await prisma.teamMember.deleteMany({
          where: {
            OR: [
              { userId: { in: userIds } },
              ...(teamId ? [{ teamId: BigInt(teamId) }] : []),
            ],
          },
        });
        if (teamId) {
          await prisma.team.deleteMany({ where: { id: BigInt(teamId) } });
        }
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    }
    await app.close();
  });

  it('陌生登录用户按自增 id 枚举：拿不到 bio / createdAt / profileVisibility', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/users/${alice.userId}`)
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(200);
    const data = envelope<Record<string, unknown>>(res).data!;
    expect(data.nickname).toBeTruthy();
    expect(data.publicUid).toBeTruthy();
    expect('bio' in data).toBe(false);
    expect('createdAt' in data).toBe(false);
    expect('profileVisibility' in data).toBe(false);
  });

  it('陌生登录用户按 UID 查：同样精简（加好友入口够用）', async () => {
    const uidRow = await prisma.user.findUnique({
      where: { id: BigInt(alice.userId) },
      select: { publicUid: true },
    });
    const res = await request(app.getHttpServer())
      .get(`/api/v1/users/by-uid?uid=${uidRow!.publicUid}`)
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(200);
    const data = envelope<Record<string, unknown>>(res).data!;
    expect(data.id).toBe(alice.userId);
    expect('bio' in data).toBe(false);
    expect('createdAt' in data).toBe(false);
  });

  it('同有效课题组成员：返回完整资料', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/users/${alice.userId}`)
      .set('Authorization', `Bearer ${carol.token}`)
      .expect(200);
    const data = envelope<Record<string, unknown>>(res).data!;
    expect(data.bio).toBe(BIO);
    expect(data.createdAt).toBeTruthy();
  });

  it('共享组解散后：不再算同组，回落精简字段', async () => {
    await prisma.team.update({
      where: { id: BigInt(teamId) },
      data: { deleted: 1 },
    });
    const res = await request(app.getHttpServer())
      .get(`/api/v1/users/${alice.userId}`)
      .set('Authorization', `Bearer ${carol.token}`)
      .expect(200);
    const data = envelope<Record<string, unknown>>(res).data!;
    expect('bio' in data).toBe(false);
    await prisma.team.update({
      where: { id: BigInt(teamId) },
      data: { deleted: 0 },
    });
  });

  it('成为好友后：返回完整资料', async () => {
    await prisma.friendship.create({
      data: {
        requesterId: BigInt(bob.userId),
        addresseeId: BigInt(alice.userId),
        status: 'accepted',
      },
    });
    const res = await request(app.getHttpServer())
      .get(`/api/v1/users/${alice.userId}`)
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(200);
    const data = envelope<Record<string, unknown>>(res).data!;
    expect(data.bio).toBe(BIO);
    expect(data.relation).toBe('friends');
  });

  it('可见范围口径不回退：private 对陌生人 403、friends 对非好友 403', async () => {
    await request(app.getHttpServer())
      .put('/api/v1/users/me')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ profileVisibility: 'private' })
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/users/${alice.userId}`)
      .set('Authorization', `Bearer ${bob.token}`)
      .expect(403);

    // carol 是同组但不是好友：friends 档仍应 403（档位判定先于字段收敛）
    await request(app.getHttpServer())
      .put('/api/v1/users/me')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ profileVisibility: 'friends' })
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/users/${alice.userId}`)
      .set('Authorization', `Bearer ${carol.token}`)
      .expect(403);
  });

  it('本人视角完整（含 username）', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/users/${alice.userId}`)
      .set('Authorization', `Bearer ${alice.token}`)
      .expect(200);
    const data = envelope<Record<string, unknown>>(res).data!;
    expect(data.isSelf).toBe(true);
    expect(data.username).toBe(`${PREFIX}_alice`);
    expect(data.bio).toBe(BIO);
  });
});
