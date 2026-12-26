/** T-1b 精确隔离与清理；项目/任务业务动作在 spec 中经 HTTP 执行。 */
import { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createIntegrationApp, registerUser } from './setup';

export class ProjectTaskFixture {
  app!: INestApplication<App>;
  prisma!: PrismaService;
  users: Awaited<ReturnType<typeof registerUser>>[] = [];
  teamIds: bigint[] = [];
  private readonly prefix = `t1b_${randomUUID().slice(0, 8)}`;

  async init() {
    this.app = await createIntegrationApp();
    this.prisma = this.app.get(PrismaService);
    await this.prisma.$queryRaw`SELECT 1`;
    // 仅停止计时器，不替换 Provider，避免分钟提醒任务干扰串行的显式业务动作。
    for (const job of this.app.get(SchedulerRegistry).getCronJobs().values()) {
      await job.stop();
    }
    for (const suffix of ['a', 'member', 'b', 'none']) {
      this.users.push(await registerUser(this.app, `${this.prefix}_${suffix}`));
    }
  }

  /** 每条用例使用独立两组，参与度断言不受其他用例历史流水影响。 */
  async teams() {
    const [alice, member, bob] = this.users;
    const ids: bigint[] = [];
    for (const [owner, suffix] of [
      [alice, 'a'],
      [bob, 'b'],
    ] as const) {
      const team = await this.prisma.team.create({
        data: {
          name: `${this.prefix}_${this.teamIds.length}`,
          ownerId: BigInt(owner.userId),
          inviteCode: `t${randomUUID().replaceAll('-', '').slice(0, 15)}`,
        },
      });
      this.teamIds.push(team.id);
      ids.push(team.id);
      await this.prisma.teamMember.create({
        data: { teamId: team.id, userId: BigInt(owner.userId), role: 'owner' },
      });
      if (suffix === 'a') {
        await this.prisma.teamMember.create({
          data: {
            teamId: team.id,
            userId: BigInt(member.userId),
            role: 'member',
          },
        });
      }
    }
    return { teamA: ids[0].toString(), teamB: ids[1].toString() };
  }

  async close() {
    try {
      if (!this.prisma) return;
      const ids = this.users.map((user) => BigInt(user.userId));
      // 从本套件精确 teamId 查所有行（含逻辑删除），即使用例中途失败也能找到。
      const projects = await this.prisma.project.findMany({
        where: { teamId: { in: this.teamIds } },
        select: { id: true },
      });
      const projectIds = projects.map((row) => row.id);
      const tasks = await this.prisma.task.findMany({
        where: { projectId: { in: projectIds } },
        select: { id: true },
      });
      const taskIds = tasks.map((row) => row.id);
      const conversations = await this.prisma.conversation.findMany({
        where: { type: 'comment', refType: 'task', refId: { in: taskIds } },
        select: { id: true },
      });
      const conversationIds = conversations.map((row) => row.id);
      // 只清本套件持有的记录，不用全库清空或按别的套件前缀删除。
      await this.prisma.$transaction(
        async (tx) => {
          await tx.message.deleteMany({
            where: { conversationId: { in: conversationIds } },
          });
          await tx.conversationMember.deleteMany({
            where: { conversationId: { in: conversationIds } },
          });
          await tx.conversation.deleteMany({
            where: { id: { in: conversationIds } },
          });
          await tx.activityLog.deleteMany({
            where: { teamId: { in: this.teamIds } },
          });
          await tx.taskAssignee.deleteMany({
            where: { taskId: { in: taskIds } },
          });
          await tx.task.deleteMany({
            where: { projectId: { in: projectIds } },
          });
          await tx.milestone.deleteMany({
            where: { projectId: { in: projectIds } },
          });
          await tx.projectMember.deleteMany({
            where: { projectId: { in: projectIds } },
          });
          await tx.project.deleteMany({ where: { id: { in: projectIds } } });
          await tx.teamMember.deleteMany({
            where: { teamId: { in: this.teamIds } },
          });
          await tx.team.deleteMany({ where: { id: { in: this.teamIds } } });
          await tx.user.deleteMany({ where: { id: { in: ids } } });
        },
        { timeout: 30000 },
      );
    } finally {
      if (this.app) await this.app.close();
    }
  }
}
