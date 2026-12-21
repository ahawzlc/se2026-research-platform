import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma, Team, TeamMember } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BizException, ErrorCode } from '../common/result';
import { formatDateTime, toIdString } from '../common/datetime';
import { isUniqueViolation } from '../common/prisma-errors';
import type { CreateTeamDto } from './dto/create-team.dto';
import type { JoinTeamDto } from './dto/join-team.dto';
import type { UpdateMemberRoleDto } from './dto/update-member-role.dto';
import type { TransferOwnerDto } from './dto/transfer-owner.dto';
import type { ListMembersQueryDto } from './dto/list-members.query';

/** 邀请码字母表：大写字母 + 数字，去掉易混淆的 I / L / O / 0 / 1 */
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const INVITE_CODE_LENGTH = 8;
/** 生成碰撞（撞 uk_team_invite_code）时的重试上限，31^8 组合下几乎不会触发 */
const INVITE_MAX_RETRY = 3;

/** 建组返回：邀请码建组时返回，组长之后也可通过 GET /teams/:id/invite-code 回查 */
export interface CreatedTeam {
  id: string;
  name: string;
  description: string;
  inviteCode: string;
  ownerId: string;
  createdAt: string;
}

/** 「我的课题组」条目 */
export interface MyTeamItem {
  id: string;
  name: string;
  description: string;
  role: string;
  /** 有效成员数（deleted=0 且用户未注销），前端列表展示用 */
  memberCount: number;
  joinedAt: string;
}

/** 成员条目（绝不含 passwordHash） */
export interface TeamMemberItem {
  userId: string;
  username: string;
  nickname: string;
  avatar: string;
  email: string;
  role: string;
  joinedAt: string;
}

/** 退出课题组返回 */
export interface LeaveTeamResult {
  left: true;
  /** 仅剩组长本人退出时自动解散课题组，此字段为 true */
  dissolved: boolean;
}

interface LockedTeam {
  id: bigint;
  ownerId: bigint;
}

/**
 * 课题组服务（任务卡 A-2）。
 *
 * 约定：
 *   - 建组 / 入组不产生埋点（红线 8：ActivityType 固定 9 类，无对应类型）；
 *   - 权限按 team_member 表逐组校验，令牌里的 roles 只是快照，不作为依据；
 *   - 所有查询显式带 deleted: 0（红线 5）。
 */
@Injectable()
export class TeamsService {
  constructor(private readonly prisma: PrismaService) {}

  /** 建组：team 与组长记录同一事务写入，任一失败整体回滚 */
  async createTeam(userId: string, dto: CreateTeamDto): Promise<CreatedTeam> {
    const team = await this.prisma.$transaction((tx) =>
      this.createTeamInTransaction(tx, BigInt(userId), {
        name: dto.name,
        description: dto.description ?? '',
      }),
    );
    return this.toCreatedTeam(team);
  }

  /**
   * 在调用方事务内建组（卡 E-2 审批通过后「自动建组」复用，避免重复一套建组逻辑）。
   *
   * team 与组长记录写入调用方的事务：调用方后续步骤失败时一并回滚。
   * 邀请码撞唯一索引时换码重试；MySQL 下单条语句失败不会中止事务，可以原地重试。
   * 返回值里的邀请码建组时给出一次，组长之后可随时通过 getInviteCode 回查。
   */
  async createTeamInTransaction(
    tx: Prisma.TransactionClient,
    ownerId: bigint,
    input: { name: string; description?: string },
  ): Promise<Team> {
    for (let attempt = 1; attempt <= INVITE_MAX_RETRY; attempt++) {
      const inviteCode = this.generateInviteCode();
      try {
        const created = await tx.team.create({
          data: {
            name: input.name,
            description: input.description ?? '',
            ownerId,
            inviteCode,
          },
        });
        await tx.teamMember.create({
          data: { teamId: created.id, userId: ownerId, role: 'owner' },
        });
        return created;
      } catch (error) {
        if (!isUniqueViolation(error)) {
          throw error;
        }
        // 邀请码撞唯一索引，换一个重来
      }
    }
    throw new BizException(ErrorCode.INTERNAL, '邀请码生成失败，请重试');
  }

  /**
   * 确保用户是该组的有效成员（卡 E-2 审批通过后「自动入组」用），须在业务事务内调用。
   *
   * 与 join 的区别：已是成员时不报错（申请人可能已凭邀请码先入组）；
   * 曾退出（软删）的成员恢复原行——uk_team_member(team_id, user_id) 不过滤软删行，不能新增。
   *
   * 返回「本次调用是否真的给课题组增加了一名有效成员」，调用方据此决定是否占用名额。
   * 查询之后若有人并发入组（如申请人恰好同时凭邀请码入组），以唯一索引的结论为准：落败返回 false。
   */
  async ensureMemberInTransaction(
    tx: Prisma.TransactionClient,
    teamId: bigint,
    userId: bigint,
  ): Promise<boolean> {
    const existing = await tx.teamMember.findFirst({
      where: { teamId, userId },
      select: { id: true, deleted: true },
    });
    if (!existing) {
      try {
        await tx.teamMember.create({
          data: { teamId, userId, role: 'member' },
        });
      } catch (error) {
        // MySQL 下单条语句失败不中止事务：撞唯一键说明成员行已由别人写入
        if (isUniqueViolation(error)) {
          return false;
        }
        throw error;
      }
      return true;
    }
    if (existing.deleted === 0) {
      return false;
    }
    // 带 deleted: 1 条件：恢复的同时若被并发恢复，影响行数为 0，不算本次新增
    const revived = await tx.teamMember.updateMany({
      where: { id: existing.id, deleted: 1 },
      data: { deleted: 0, role: 'member' },
    });
    return revived.count === 1;
  }

  /** 凭邀请码入组；曾退出（软删）的成员恢复身份而不是新增行 */
  async join(userId: string, dto: JoinTeamDto): Promise<MyTeamItem> {
    const team = await this.prisma.team.findFirst({
      where: { inviteCode: dto.inviteCode, deleted: 0 },
    });
    if (!team) {
      throw BizException.notFound('邀请码无效');
    }

    const memberId = BigInt(userId);
    const existing = await this.prisma.teamMember.findFirst({
      where: { teamId: team.id, userId: memberId },
    });
    if (!existing) {
      try {
        await this.prisma.teamMember.create({
          data: { teamId: team.id, userId: memberId, role: 'member' },
        });
      } catch (error) {
        // 并发入组时唯一索引兜底
        if (isUniqueViolation(error)) {
          throw BizException.conflict('已在课题组中');
        }
        throw error;
      }
    } else if (existing.deleted === 1) {
      // uk_team_member(team_id, user_id) 不过滤软删行，退出后重入必须复用原行
      await this.prisma.teamMember.update({
        where: { id: existing.id },
        data: { deleted: 0, role: 'member' },
      });
    } else {
      throw BizException.conflict('已在课题组中');
    }

    return this.toMyTeamItem(
      team,
      'member',
      new Date(),
      await this.activeMemberCount(team.id),
    );
  }

  /** 当前用户加入的课题组（组本身已删的不再返回） */
  async myTeams(userId: string): Promise<MyTeamItem[]> {
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId: BigInt(userId), deleted: 0 },
      include: { team: true },
      orderBy: { createdAt: 'asc' },
    });
    const active = memberships.filter((item) => item.team.deleted === 0);
    // 一次 groupBy 拿齐各组成员数，避免逐组 count 的 N+1
    const counts = await this.countActiveMembersByTeam(
      active.map((item) => item.team.id),
    );
    return active.map((item) =>
      this.toMyTeamItem(
        item.team,
        item.role,
        item.createdAt,
        counts.get(item.team.id.toString()) ?? 0,
      ),
    );
  }

  /** 成员列表：仅本组成员可看（红线 9：查询必须带团队归属校验） */
  async listMembers(
    teamIdParam: string,
    userId: string,
    query: ListMembersQueryDto,
  ) {
    const teamId = this.parseId(teamIdParam);
    const team = teamId
      ? await this.prisma.team.findFirst({ where: { id: teamId, deleted: 0 } })
      : null;
    if (!team) {
      throw BizException.notFound('课题组不存在');
    }
    await this.requireMembership(team.id, userId);

    const page = query.page ?? 1;
    const size = query.size ?? 50;
    const where = { teamId: team.id, deleted: 0 };
    const [total, rows] = await Promise.all([
      this.prisma.teamMember.count({ where }),
      this.prisma.teamMember.findMany({
        where,
        include: { user: true },
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * size,
        take: size,
      }),
    ]);
    return {
      list: rows.map((row) => this.toMemberItem(row)),
      total,
      page,
      size,
    };
  }

  /**
   * 查看邀请码（Issue #92）：仅组长可操作，供随时重看与再次分享。
   * 只读路径，不需要事务与行锁。
   */
  async getInviteCode(
    teamIdParam: string,
    operatorId: string,
  ): Promise<{ inviteCode: string }> {
    const teamId = this.parseId(teamIdParam);
    const team = teamId
      ? await this.prisma.team.findFirst({ where: { id: teamId, deleted: 0 } })
      : null;
    if (!team) {
      throw BizException.notFound('课题组不存在');
    }

    const operator = await this.requireMembership(team.id, operatorId);
    if (operator.role !== 'owner') {
      throw BizException.forbidden('仅组长可查看邀请码');
    }
    return { inviteCode: team.inviteCode };
  }

  /** 修改成员角色：仅组长可操作；组长本人的角色不在此修改 */
  async updateMemberRole(
    teamIdParam: string,
    operatorId: string,
    targetUserIdParam: string,
    dto: UpdateMemberRoleDto,
  ): Promise<TeamMemberItem> {
    const teamId = this.parseId(teamIdParam);
    const team = teamId
      ? await this.prisma.team.findFirst({ where: { id: teamId, deleted: 0 } })
      : null;
    if (!team) {
      throw BizException.notFound('课题组不存在');
    }

    const operator = await this.requireMembership(team.id, operatorId);
    if (operator.role !== 'owner') {
      throw BizException.forbidden('仅组长可修改成员角色');
    }

    const targetUserId = this.parseId(targetUserIdParam);
    const target = targetUserId
      ? await this.prisma.teamMember.findFirst({
          where: { teamId: team.id, userId: targetUserId, deleted: 0 },
        })
      : null;
    if (!target) {
      throw BizException.notFound('该用户不是课题组成员');
    }
    if (target.role === 'owner') {
      throw BizException.param('不能修改组长的角色');
    }

    await this.prisma.teamMember.update({
      where: { id: target.id },
      data: { role: dto.role },
    });
    const updated = await this.prisma.teamMember.findFirst({
      where: { id: target.id },
      include: { user: true },
    });
    // update 与 findFirst 之间行不会消失（本接口无删除路径），防御性兜底
    if (!updated) {
      throw BizException.notFound('该用户不是课题组成员');
    }
    return this.toMemberItem(updated);
  }

  /**
   * 退出课题组（Issue #77）。
   *
   * - 普通成员/管理员：直接软删本人 team_member，历史任务/成果/参与度数据保留；
   * - 组长且组内还有其他有效成员：抛 409，要求先转让组长；
   * - 组长且组内仅剩自己一人：同一事务软删本人成员行与课题组（退出并解散），旧邀请码失效。
   * 事务内锁定 team 行，避免并发转让/解散/退出导致无组长状态。
   */
  async leaveTeam(
    teamIdParam: string,
    userId: string,
  ): Promise<LeaveTeamResult> {
    const teamId = this.parseId(teamIdParam);
    if (!teamId) {
      throw BizException.notFound('课题组不存在');
    }

    const memberUserId = BigInt(userId);
    return this.prisma.$transaction(async (tx) => {
      await this.lockTeam(tx, teamId);

      const membership = await tx.teamMember.findFirst({
        where: { teamId, userId: memberUserId, deleted: 0 },
      });
      if (!membership) {
        throw BizException.forbidden('不是该课题组的成员，无权访问');
      }

      if (membership.role === 'owner') {
        const otherCount = await tx.teamMember.count({
          where: {
            teamId,
            deleted: 0,
            userId: { not: memberUserId },
          },
        });
        if (otherCount > 0) {
          throw BizException.conflict('组长退出前请先将组长转让给其他成员');
        }
        await tx.teamMember.update({
          where: { id: membership.id },
          data: { deleted: 1 },
        });
        await tx.team.update({
          where: { id: teamId },
          data: { deleted: 1 },
        });
        return { left: true as const, dissolved: true };
      }

      await tx.teamMember.update({
        where: { id: membership.id },
        data: { deleted: 1 },
      });
      return { left: true as const, dissolved: false };
    });
  }

  /**
   * 转让组长身份（Issue #77）：仅当前组长可操作。
   * 同一事务内更新 team.ownerId、将目标设为 owner、原组长降为 admin。
   */
  async transferOwner(
    teamIdParam: string,
    operatorId: string,
    dto: TransferOwnerDto,
  ): Promise<TeamMemberItem> {
    const teamId = this.parseId(teamIdParam);
    if (!teamId) {
      throw BizException.notFound('课题组不存在');
    }
    const targetUserId = this.parseId(dto.newOwnerUserId);
    if (!targetUserId) {
      throw BizException.param('新组长用户 ID 必须为正整数字符串');
    }

    const operatorUserId = BigInt(operatorId);
    return this.prisma.$transaction(async (tx) => {
      await this.lockTeam(tx, teamId);

      const operator = await tx.teamMember.findFirst({
        where: { teamId, userId: operatorUserId, deleted: 0 },
      });
      if (!operator) {
        throw BizException.forbidden('不是该课题组的成员，无权访问');
      }
      if (operator.role !== 'owner') {
        throw BizException.forbidden('仅组长可转让组长身份');
      }
      if (targetUserId === operatorUserId) {
        throw BizException.param('不能将组长转让给自己');
      }

      const target = await tx.teamMember.findFirst({
        where: { teamId, userId: targetUserId, deleted: 0 },
        include: { user: true },
      });
      if (!target) {
        throw BizException.notFound('目标用户不是课题组成员');
      }

      await tx.team.update({
        where: { id: teamId },
        data: { ownerId: targetUserId },
      });
      await tx.teamMember.update({
        where: { id: operator.id },
        data: { role: 'admin' },
      });
      await tx.teamMember.update({
        where: { id: target.id },
        data: { role: 'owner' },
      });

      return this.toMemberItem({ ...target, role: 'owner' });
    });
  }

  /**
   * 移除课题组成员（Issue #77）：仅组长可操作，不可移除自己或组长。
   */
  async removeMember(
    teamIdParam: string,
    operatorId: string,
    targetUserIdParam: string,
  ): Promise<{ removed: true }> {
    const teamId = this.parseId(teamIdParam);
    if (!teamId) {
      throw BizException.notFound('课题组不存在');
    }

    const operatorUserId = BigInt(operatorId);
    return this.prisma.$transaction(async (tx) => {
      await this.lockTeam(tx, teamId);

      const operator = await tx.teamMember.findFirst({
        where: { teamId, userId: operatorUserId, deleted: 0 },
      });
      if (!operator) {
        throw BizException.forbidden('不是该课题组的成员，无权访问');
      }
      if (operator.role !== 'owner') {
        throw BizException.forbidden('仅组长可移除成员');
      }

      const targetUserId = this.parseId(targetUserIdParam);
      if (!targetUserId) {
        throw BizException.notFound('该用户不是课题组成员');
      }
      if (targetUserId === operatorUserId) {
        throw BizException.param('不能移除自己，请使用退出课题组');
      }

      const target = await tx.teamMember.findFirst({
        where: { teamId, userId: targetUserId, deleted: 0 },
      });
      if (!target) {
        throw BizException.notFound('该用户不是课题组成员');
      }
      if (target.role === 'owner') {
        throw BizException.param('不能移除组长');
      }

      await tx.teamMember.update({
        where: { id: target.id },
        data: { deleted: 1 },
      });
      return { removed: true as const };
    });
  }

  // ---------------------------------------------------------------- 内部

  /** 事务内锁定有效课题组行（SELECT ... FOR UPDATE），不存在或已删抛 404 */
  private async lockTeam(
    tx: Prisma.TransactionClient,
    teamId: bigint,
  ): Promise<LockedTeam> {
    const [row] = await tx.$queryRaw<LockedTeam[]>`
      SELECT id, owner_id AS ownerId
      FROM team
      WHERE id = ${teamId} AND deleted = 0
      FOR UPDATE
    `;
    if (!row) {
      throw BizException.notFound('课题组不存在');
    }
    return row;
  }

  /** 生成 8 位无混淆字符的随机邀请码 */
  private generateInviteCode(): string {
    const bytes = randomBytes(INVITE_CODE_LENGTH);
    let code = '';
    for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
      code += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
    }
    return code;
  }

  /** 路径 id 统一校验：非数字返回 null，由调用方按 404 处理 */
  private parseId(value: string): bigint | null {
    return /^\d+$/.test(value) ? BigInt(value) : null;
  }

  /** 校验用户是该组成员，返回成员记录；不是则 403 */
  private async requireMembership(
    teamId: bigint,
    userId: string,
  ): Promise<TeamMember> {
    const membership = await this.prisma.teamMember.findFirst({
      where: { teamId, userId: BigInt(userId), deleted: 0 },
    });
    if (!membership) {
      throw BizException.forbidden('不是该课题组的成员，无权访问');
    }
    return membership;
  }

  private toCreatedTeam(team: Team): CreatedTeam {
    return {
      id: toIdString(team.id),
      name: team.name,
      description: team.description,
      inviteCode: team.inviteCode,
      ownerId: toIdString(team.ownerId),
      createdAt: formatDateTime(team.createdAt),
    };
  }

  /** 单个课题组的有效成员数：成员行未删且用户未注销（memberCount 口径） */
  private async activeMemberCount(teamId: bigint): Promise<number> {
    return this.prisma.teamMember.count({
      where: { teamId, deleted: 0, user: { deleted: 0 } },
    });
  }

  /** 一批课题组的有效成员数（key 为 id 字符串），供 myTeams 一次查齐 */
  private async countActiveMembersByTeam(
    teamIds: bigint[],
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (teamIds.length === 0) {
      return counts;
    }
    const groups = await this.prisma.teamMember.groupBy({
      by: ['teamId'],
      where: { teamId: { in: teamIds }, deleted: 0, user: { deleted: 0 } },
      _count: { _all: true },
    });
    for (const group of groups) {
      counts.set(group.teamId.toString(), group._count._all);
    }
    return counts;
  }

  private toMyTeamItem(
    team: Team,
    role: string,
    joinedAt: Date,
    memberCount: number,
  ): MyTeamItem {
    return {
      id: toIdString(team.id),
      name: team.name,
      description: team.description,
      role,
      memberCount,
      joinedAt: formatDateTime(joinedAt),
    };
  }

  private toMemberItem(
    row: TeamMember & {
      user: {
        username: string;
        nickname: string;
        avatar: string;
        email: string;
      };
    },
  ): TeamMemberItem {
    return {
      userId: toIdString(row.userId),
      username: row.user.username,
      nickname: row.user.nickname,
      avatar: row.user.avatar,
      email: row.user.email,
      role: row.role,
      joinedAt: formatDateTime(row.createdAt),
    };
  }
}
