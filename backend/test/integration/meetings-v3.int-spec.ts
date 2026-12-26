/** V-3 真库验收：会议结束、权限与未开始会议提醒。 */
import { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { App } from 'supertest/types';
import request from 'supertest';
import { PrismaService } from '../../src/prisma/prisma.service';
import { MeetingReminderService } from '../../src/meetings/meeting-reminder.service';
import { formatDateTime } from '../../src/common/datetime';
import {
  createIntegrationApp,
  envelope,
  maybe,
  registerUser,
  RUN,
} from './setup';

maybe('V-3 会议提前结束与管理权限真库集成', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let reminder: MeetingReminderService;
  let owner: Awaited<ReturnType<typeof registerUser>>;
  let creator: Awaited<ReturnType<typeof registerUser>>;
  let member: Awaited<ReturnType<typeof registerUser>>;
  let teamId: bigint;
  let projectId: bigint;
  const userIds: bigint[] = [];
  const meetingIds: bigint[] = [];
  const projectIds: bigint[] = [];
  const conversationIds: bigint[] = [];

  beforeAll(async () => {
    app = await createIntegrationApp();
    prisma = app.get(PrismaService);
    reminder = app.get(MeetingReminderService);
    for (const job of app.get(SchedulerRegistry).getCronJobs().values()) {
      await job.stop();
    }

    owner = await registerUser(app, `v3_owner_${RUN}`);
    creator = await registerUser(app, `v3_creator_${RUN}`);
    member = await registerUser(app, `v3_member_${RUN}`);
    userIds.push(
      ...[owner, creator, member].map((user) => BigInt(user.userId)),
    );

    const team = await prisma.team.create({
      data: {
        name: `V-3 测试组 ${RUN}`,
        ownerId: BigInt(owner.userId),
        inviteCode: `v3${RUN}`,
      },
    });
    teamId = team.id;
    await prisma.teamMember.createMany({
      data: [
        { teamId, userId: BigInt(owner.userId), role: 'owner' },
        { teamId, userId: BigInt(creator.userId), role: 'member' },
        { teamId, userId: BigInt(member.userId), role: 'member' },
      ],
    });
    const project = await prisma.project.create({
      data: { teamId, name: `V-3 测试项目 ${RUN}` },
    });
    projectId = project.id;
    projectIds.push(projectId);
  });

  afterAll(async () => {
    try {
      if (prisma) {
        if (conversationIds.length > 0) {
          await prisma.message.deleteMany({
            where: { conversationId: { in: conversationIds } },
          });
          await prisma.conversationMember.deleteMany({
            where: { conversationId: { in: conversationIds } },
          });
          await prisma.conversation.deleteMany({
            where: { id: { in: conversationIds } },
          });
        }
        await prisma.notification.deleteMany({
          where: { userId: { in: userIds } },
        });
        await prisma.meetingAttendee.deleteMany({
          where: { meetingId: { in: meetingIds } },
        });
        await prisma.activityLog.deleteMany({ where: { teamId } });
        await prisma.meeting.deleteMany({ where: { id: { in: meetingIds } } });
        await prisma.project.deleteMany({ where: { id: { in: projectIds } } });
        await prisma.teamMember.deleteMany({ where: { teamId } });
        await prisma.team.delete({ where: { id: teamId } });
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } finally {
      if (app) await app.close();
    }
  });

  async function createMeeting(heldAt: Date | null) {
    const response = await request(app.getHttpServer())
      .post('/api/v1/meetings')
      .set('Authorization', `Bearer ${creator.token}`)
      .send({
        projectId: projectId.toString(),
        title: `V-3 会议 ${meetingIds.length}`,
        heldAt: heldAt ? formatDateTime(heldAt) : undefined,
        attendeeIds: [creator.userId, member.userId],
      })
      .expect(201);
    const body = envelope<{
      id: string;
      status: string;
      canManage: boolean;
      attendees: Array<{ userId: string }>;
    }>(response);
    expect(body.code).toBe(0);
    expect(body.data?.canManage).toBe(true);
    meetingIds.push(BigInt(body.data!.id));
    return body.data!;
  }

  it('创建人/组长可管理；普通组员的编辑、结束、删除接口均返回 403', async () => {
    const meeting = await createMeeting(null);
    const memberDetail = await request(app.getHttpServer())
      .get(`/api/v1/meetings/${meeting.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(envelope<{ canManage: boolean }>(memberDetail).data?.canManage).toBe(
      false,
    );

    await request(app.getHttpServer())
      .put(`/api/v1/meetings/${meeting.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ title: '不允许编辑' })
      .expect(403);
    await request(app.getHttpServer())
      .post(`/api/v1/meetings/${meeting.id}/end`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/v1/meetings/${meeting.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(403);

    await request(app.getHttpServer())
      .put(`/api/v1/meetings/${meeting.id}`)
      .set('Authorization', `Bearer ${creator.token}`)
      .send({ title: '创建人可编辑' })
      .expect(200);
    await request(app.getHttpServer())
      .put(`/api/v1/meetings/${meeting.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: '组长也可编辑' })
      .expect(200);
  });

  it('提前结束未开始会议后列表、详情和讨论区立即结束；cron 不推提醒；重复请求幂等', async () => {
    const now = new Date(Math.ceil(Date.now() / 1000) * 1000);
    const meeting = await createMeeting(new Date(now.getTime() + 30 * 60_000));
    expect(meeting.status).toBe('upcoming');

    const conversationResponse = await request(app.getHttpServer())
      .post('/api/v1/conversations/meeting')
      .set('Authorization', `Bearer ${member.token}`)
      .send({ meetingId: meeting.id })
      .expect(201);
    const conversation = envelope<{ id: string }>(conversationResponse).data!;
    const conversationId = BigInt(conversation.id);
    conversationIds.push(conversationId);

    const readOnlyBefore = await request(app.getHttpServer())
      .get(`/api/v1/conversations/meeting/${conversation.id}/readonly`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(envelope<{ readOnly: boolean }>(readOnlyBefore).data?.readOnly).toBe(
      false,
    );

    const endResponse = await request(app.getHttpServer())
      .post(`/api/v1/meetings/${meeting.id}/end`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(201);
    const ended = envelope<{ status: string; endedAt: string }>(
      endResponse,
    ).data;
    expect(ended?.status).toBe('ended');
    expect(ended?.endedAt).not.toBe('');

    const listResponse = await request(app.getHttpServer())
      .get('/api/v1/meetings')
      .query({ projectId: projectId.toString(), page: 1, size: 100 })
      .set('Authorization', `Bearer ${creator.token}`)
      .expect(200);
    const listed = envelope<{ list: Array<{ id: string; status: string }> }>(
      listResponse,
    ).data?.list.find((row) => row.id === meeting.id);
    expect(listed?.status).toBe('ended');

    const readOnlyAfter = await request(app.getHttpServer())
      .get(`/api/v1/conversations/meeting/${conversation.id}/readonly`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(
      envelope<{ readOnly: boolean; reason: string }>(readOnlyAfter).data,
    ).toEqual({
      readOnly: true,
      reason: '会议已结束，讨论区只读',
    });
    await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conversation.id}/messages`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ content: '结束后不应发送' })
      .expect(403);

    await reminder.runOnce(now);
    expect(
      await prisma.notification.count({
        where: {
          refType: 'meeting',
          refId: BigInt(meeting.id),
          type: 'meeting_upcoming',
          deleted: 0,
        },
      }),
    ).toBe(0);

    const repeated = await request(app.getHttpServer())
      .post(`/api/v1/meetings/${meeting.id}/end`)
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(201);
    expect(envelope<{ status: string }>(repeated).data?.status).toBe('ended');
  });

  it('heldAt 空字符串可清除；creatorId 为空的历史会议按全组可管', async () => {
    const meeting = await createMeeting(new Date(Date.now() + 60 * 60_000));
    const cleared = await request(app.getHttpServer())
      .put(`/api/v1/meetings/${meeting.id}`)
      .set('Authorization', `Bearer ${creator.token}`)
      .send({ heldAt: '' })
      .expect(200);
    expect(envelope<{ heldAt: string }>(cleared).data?.heldAt).toBe('');

    const legacy = await prisma.meeting.create({
      data: {
        projectId,
        title: `V-3 creator 未回填 ${RUN}`,
        heldAt: new Date(Date.now() + 60 * 60_000),
        creatorId: null,
      },
    });
    meetingIds.push(legacy.id);
    const memberDetail = await request(app.getHttpServer())
      .get(`/api/v1/meetings/${legacy.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
    expect(envelope<{ canManage: boolean }>(memberDetail).data?.canManage).toBe(
      true,
    );
    await request(app.getHttpServer())
      .delete(`/api/v1/meetings/${legacy.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .expect(200);
  });
});
