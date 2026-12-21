import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BizException } from '../common/result';
import { formatDateTime, toIdString } from '../common/datetime';
import { listUserTeamIds, parseId } from '../common/team-access';
import {
  APPROVAL_TITLE_SUBJECT_MAX,
  APPROVAL_TYPES,
  APPROVAL_TYPE_META,
  APPROVER_ROLES,
  type ApprovalDecision,
  type ApprovalRefType,
  type ApprovalStatus,
  type ApprovalType,
} from './approval.constants';
import type { CreateApprovalDto } from './dto/create-approval.dto';
import type { DecideApprovalDto } from './dto/decide-approval.dto';
import type { ListApprovalsQueryDto } from './dto/list-approvals.query';

/** 审批单里的人：只给昵称与头像（与组队申请的申请人卡片同口径） */
export interface ApprovalUserCard {
  id: string;
  nickname: string;
  avatar: string;
}

/** 被审批对象在审批单里的摘要 */
export interface ApprovalRefItem {
  /** project / achievement */
  type: ApprovalRefType;
  id: string;
  /** 对象已被删除时为空串 */
  title: string;
  /** 所属项目 id：项目是它自己，成果是它挂靠的项目 */
  projectId: string;
  /** 对象在提交之后被删除：详情据此提示，此时不能再审批 */
  deleted: boolean;
}

/** 审批单条目（提交 / 列表 / 详情 / 审批的响应共用） */
export interface ApprovalItem {
  id: string;
  type: ApprovalType;
  /** pending 待审批 / approved 已通过 / rejected 已驳回 */
  status: ApprovalStatus;
  team: { id: string; name: string };
  ref: ApprovalRefItem;
  applicant: ApprovalUserCard;
  approver: ApprovalUserCard;
  /** 申请说明；未填为空串 */
  note: string;
  /** 审批意见（驳回时即驳回理由）；未处理为空串 */
  comment: string;
  /** 当前用户能否处理：不是申请人、是指定审批人或课题组组长、此刻仍是组长或管理员、且尚未处理 */
  canDecide: boolean;
  createdAt: string;
  /** 未处理为空串 */
  decidedAt: string;
}

/** 分页返回结构（docs/01 第四节） */
export interface PageData<T> {
  list: T[];
  total: number;
  page: number;
  size: number;
}

/** 「创建即提交审批」时调用方要提供的最小信息（卡 A-2 / A-3 经 createInTransaction 传入） */
export interface CreateApprovalInTransactionInput {
  type: ApprovalType;
  refId: bigint;
  /** 被审批对象的名称，用于通知文案 */
  title: string;
  teamId: bigint;
  applicantId: bigint;
  approverId: bigint;
  note?: string;
}

// ---------------------------------------------------------------- 被审批对象

/** 被审批对象的统一视图（项目 / 成果两种），审批流程只面对这个形状 */
interface ApprovalRefRow {
  id: bigint;
  title: string;
  teamId: bigint;
  projectId: bigint;
  /** 0 可见；对象自身（成果还包括它的所属项目）被逻辑删除时为 1 */
  deleted: number;
  /** 对象自己那一列 approval_status */
  approvalStatus: string;
}

/**
 * 用到的模型代理。事务内传 tx、事务外传 PrismaService，两者同构——
 * 这样读写对象的方法不必各写一份。
 */
type Client = Pick<
  Prisma.TransactionClient,
  'project' | 'achievement' | 'teamMember' | 'user' | 'approval'
>;

/** 一种审批类型对应的对象表、文案与读写方式 */
interface ApprovalTarget {
  /** 对象所在的表（即审批单的 ref_type） */
  refType: ApprovalRefType;
  noun: string;
  label: string;
  /** 对象不存在或已删除时的 404 文案 */
  notFoundMessage: string;
  /** 提交之后对象被删除，不能再审批 */
  deletedMessage: string;
  inProgressMessage: string;
  approvedMessage: string;
  /** 按主键读一行（不过滤逻辑删除，由调用方结合 deleted 判断） */
  find(client: Client, id: bigint): Promise<ApprovalRefRow | null>;
  /** 批量读（列表组装用），结果顺序不保证 */
  findMany(client: Client, ids: bigint[]): Promise<ApprovalRefRow[]>;
  /**
   * 提交审批的原子占位：对象仍是 none / rejected 才转 pending。
   * 返回影响行数，0 表示已有在途审批（或对象已删除），调用方按 409 处理。
   */
  claim(client: Client, id: bigint): Promise<number>;
  /** 审批结论落回对象（仅当仍是 pending），返回影响行数 */
  settle(client: Client, id: bigint, status: ApprovalDecision): Promise<number>;
}

/** 可以再次提交审批的对象状态：从未走过审批，或上次被驳回 */
const SUBMITTABLE_STATUSES = ['none', 'rejected'];

const PROJECT_SELECT = {
  id: true,
  name: true,
  teamId: true,
  approvalStatus: true,
  deleted: true,
} satisfies Prisma.ProjectSelect;

const ACHIEVEMENT_SELECT = {
  id: true,
  projectId: true,
  title: true,
  approvalStatus: true,
  deleted: true,
  // 成果挂在项目下：课题组归属与「项目已删则成果不可见」都要看这一行
  project: { select: { teamId: true, deleted: true } },
} satisfies Prisma.AchievementSelect;

function toProjectRef(
  row: Prisma.ProjectGetPayload<{ select: typeof PROJECT_SELECT }>,
): ApprovalRefRow {
  return {
    id: row.id,
    title: row.name,
    teamId: row.teamId,
    projectId: row.id,
    deleted: row.deleted,
    approvalStatus: row.approvalStatus,
  };
}

function toAchievementRef(
  row: Prisma.AchievementGetPayload<{
    select: typeof ACHIEVEMENT_SELECT;
  }>,
): ApprovalRefRow {
  return {
    id: row.id,
    title: row.title,
    teamId: row.project.teamId,
    projectId: row.projectId,
    // 成果或它的所属项目任一被删，对用户来说都是「成果不存在了」
    deleted: Math.max(row.deleted, row.project.deleted),
    approvalStatus: row.approvalStatus,
  };
}

const TARGETS: Record<ApprovalType, ApprovalTarget> = {
  project_founding: {
    ...APPROVAL_TYPE_META.project_founding,
    notFoundMessage: '项目不存在',
    deletedMessage: '项目已删除，无法审批',
    inProgressMessage: '该项目已在审批中',
    approvedMessage: '该项目已通过审批，不能再次提交',
    async find(client, id) {
      const row = await client.project.findFirst({
        where: { id },
        select: PROJECT_SELECT,
      });
      return row ? toProjectRef(row) : null;
    },
    async findMany(client, ids) {
      const rows = await client.project.findMany({
        where: { id: { in: ids } },
        select: PROJECT_SELECT,
      });
      return rows.map(toProjectRef);
    },
    async claim(client, id) {
      const result = await client.project.updateMany({
        where: { id, deleted: 0, approvalStatus: { in: SUBMITTABLE_STATUSES } },
        data: { approvalStatus: 'pending' },
      });
      return result.count;
    },
    async settle(client, id, status) {
      const result = await client.project.updateMany({
        where: { id, deleted: 0, approvalStatus: 'pending' },
        data: { approvalStatus: status },
      });
      return result.count;
    },
  },
  achievement_report: {
    ...APPROVAL_TYPE_META.achievement_report,
    notFoundMessage: '成果不存在',
    deletedMessage: '成果已删除，无法审批',
    inProgressMessage: '该成果已在审批中',
    approvedMessage: '该成果已通过审批，不能再次提交',
    async find(client, id) {
      const row = await client.achievement.findFirst({
        where: { id },
        select: ACHIEVEMENT_SELECT,
      });
      return row ? toAchievementRef(row) : null;
    },
    async findMany(client, ids) {
      const rows = await client.achievement.findMany({
        where: { id: { in: ids } },
        select: ACHIEVEMENT_SELECT,
      });
      return rows.map(toAchievementRef);
    },
    async claim(client, id) {
      const result = await client.achievement.updateMany({
        where: { id, deleted: 0, approvalStatus: { in: SUBMITTABLE_STATUSES } },
        data: { approvalStatus: 'pending' },
      });
      return result.count;
    },
    async settle(client, id, status) {
      const result = await client.achievement.updateMany({
        where: { id, deleted: 0, approvalStatus: 'pending' },
        data: { approvalStatus: status },
      });
      return result.count;
    },
  },
};

// ---------------------------------------------------------------- 审批单读写

/** 查询审批单时统一带出的课题组与双方信息 */
const APPROVAL_INCLUDE = {
  team: { select: { id: true, name: true } },
  applicant: { select: { id: true, nickname: true, avatar: true } },
  approver: { select: { id: true, nickname: true, avatar: true } },
} satisfies Prisma.ApprovalInclude;

type ApprovalRow = Prisma.ApprovalGetPayload<{
  include: typeof APPROVAL_INCLUDE;
}>;

/** 通知文案里对用户的称呼：昵称优先，为空时回退到登录名（与组队申请的通知同口径） */
function displayName(user: { nickname: string; username: string }): string {
  return user.nickname || user.username;
}

/** 通知标题里的对象名称：超长以省略号结尾，保证标题不超过 200 字符 */
function subject(title: string): string {
  return title.length > APPROVAL_TITLE_SUBJECT_MAX
    ? `${title.slice(0, APPROVAL_TITLE_SUBJECT_MAX - 1)}…`
    : title;
}

/** 是否为有资格审批的组内角色（owner / admin，取值见 APPROVER_ROLES） */
function isApproverRole(role: string | undefined): boolean {
  return (
    role !== undefined && (APPROVER_ROLES as readonly string[]).includes(role)
  );
}

/** 判断「谁能批」要用到的审批单字段 */
interface DecisionAuthority {
  status: string;
  applicantId: bigint;
  approverId: bigint;
}

/**
 * 某人此刻能否处理这张审批单。审批权限的唯一定义，审批与 canDecide 都走这里：
 *   - 不是申请人本人（组长也不能批自己提交的单，否则「审批人不能是本人」会被组长身份绕过）；
 *   - 是指定审批人，**或课题组组长本人**——组长兜底是为了不留死局：
 *     审批人提交后被降级或退出课题组后，这张单仍然有人能处理；
 *   - 此刻仍是组长或管理员（被降级的指定审批人不能再批）；
 *   - 尚未处理。
 */
function canDecide(
  approval: DecisionAuthority,
  viewer: bigint,
  role: string | undefined,
): boolean {
  if (approval.status !== 'pending' || approval.applicantId === viewer) {
    return false;
  }
  const addressed = approval.approverId === viewer || role === 'owner';
  return addressed && isApproverRole(role);
}

/**
 * 审批服务（线②，卡 A-1）。
 *
 * 约定：
 *   - 一张审批单对应一次提交；通过 / 驳回是终态，驳回后重提是**新增一行**，旧行留作历史；
 *   - 对象自己那一列 approval_status 是审批状态的快照，始终与最新一张审批单同状态，
 *     两者在同一事务里变更；
 *   - 并发靠「条件更新」兜底，不靠先查后改：
 *       提交 = 把对象从 none / rejected 改成 pending（改不到就是已有在途审批，409）；
 *       审批 = 把审批单从 pending 改成结论（改不到就是已被处理，409）——防双批；
 *   - 权限全部回查 team_member，不信 JWT roles（红线 9）：
 *       提交——申请人须为对象所属课题组的有效成员；
 *       审批——须是该单的指定审批人或课题组组长，且此刻仍是组长或管理员；不能批自己提交的单；
 *       查看与审批单有关的任何信息——须是该单所属课题组的有效成员，否则 404（不泄露存在性）；
 *   - 通知经 NotificationsService.pushInTransaction 写入，与业务写入同成同败；审批本身不写埋点。
 */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** 提交审批：把一个已存在的项目 / 成果交给指定审批人（存量对象首次提交，或驳回后重提） */
  async submit(userId: string, dto: CreateApprovalDto): Promise<ApprovalItem> {
    const target = TARGETS[dto.type];
    const refId = BigInt(dto.refId);
    const approverId = BigInt(dto.approverId);

    const ref = await target.find(this.prisma, refId);
    // 对象不存在、已删除、id 非法一律 404（成果的所属项目被删同样视为不存在）
    if (!ref || ref.deleted !== 0) {
      throw BizException.notFound(target.notFoundMessage);
    }
    // 红线 9：只有对象所属课题组的有效成员才能替它提交审批。
    // 他组成员与「对象不存在」同口径 404，不泄露别组对象是否存在
    if (!(await this.isTeamMember(this.prisma, ref.teamId, userId))) {
      throw BizException.notFound(target.notFoundMessage);
    }

    // 事务外先看一眼状态，把「审批中 / 已通过」的原因说清楚；真正的占位在事务里
    if (ref.approvalStatus === 'pending') {
      throw BizException.conflict(target.inProgressMessage);
    }
    if (ref.approvalStatus === 'approved') {
      throw BizException.conflict(target.approvedMessage);
    }

    const approvalId = await this.prisma.$transaction(async (tx) => {
      // 原子占位：对象仍是 none / rejected 才转 pending，并发重复提交只有一个能成功
      const claimed = await target.claim(tx, refId);
      if (claimed === 0) {
        throw BizException.conflict(target.inProgressMessage);
      }
      return this.insertPending(tx, {
        type: dto.type,
        refId,
        title: ref.title,
        teamId: ref.teamId,
        applicantId: BigInt(userId),
        approverId,
        note: dto.note ?? '',
      });
    });
    // canDecide 相对调用者（申请人）计算，提交成功后恒为 false
    return this.requireItem(approvalId, BigInt(userId));
  }

  /**
   * 在调用方事务内，为「刚创建」的对象建一张待审批单（卡 A-2 / A-3 的「创建即提交审批」）。
   *
   * 对象与审批单在同一事务里落库，任一步失败整体回滚，不会出现
   * 「对象已是审批中、却没有审批单」的半成品。与 submit 的区别只有一处：
   * 对象是调用方刚建的，调用方创建时直接把 approvalStatus 写成 pending，这里不再做条件占位；
   * 审批人资格、审批单与通知跟 submit 同口径。
   */
  async createInTransaction(
    tx: Prisma.TransactionClient,
    input: CreateApprovalInTransactionInput,
  ): Promise<void> {
    await this.insertPending(tx, input);
  }

  /**
   * 审批列表：inbox 指定给我审批的 / outbox 我发起的；只含我仍是其成员的课题组，
   * 可用 teamId 限定到其中一个课题组
   */
  async list(
    userId: string,
    query: ListApprovalsQueryDto,
  ): Promise<PageData<ApprovalItem>> {
    const viewer = BigInt(userId);
    const page = query.page ?? 1;
    const size = query.size ?? 20;
    const teamIds = await listUserTeamIds(this.prisma, userId);
    // 没有加入任何课题组：两个箱子都是空的，按空列表返回而不是报错
    if (teamIds.length === 0) {
      return { list: [], total: 0, page, size };
    }

    const where: Prisma.ApprovalWhereInput = {
      deleted: 0,
      teamId: { in: teamIds },
      ...(query.box === 'outbox'
        ? { applicantId: viewer }
        : { approverId: viewer }),
    };
    if (query.teamId) {
      // 显式限定课题组：非法值或不是本人所在组都按空页返回（与项目列表同口径）
      const teamId = parseId(query.teamId);
      if (teamId === null || !teamIds.includes(teamId)) {
        return { list: [], total: 0, page, size };
      }
      where.teamId = teamId;
    }
    if (query.status && query.status.length > 0) {
      where.status = { in: query.status };
    }
    const [total, rows] = await Promise.all([
      this.prisma.approval.count({ where }),
      this.prisma.approval.findMany({
        where,
        include: APPROVAL_INCLUDE,
        orderBy: { id: 'desc' },
        skip: (page - 1) * size,
        take: size,
      }),
    ]);
    return { list: await this.toItems(rows, viewer), total, page, size };
  }

  /** 审批单详情：该单所属课题组的成员可见（其他组的成员与不存在同口径 404） */
  async detail(userId: string, idParam: string): Promise<ApprovalItem> {
    const { row, role } = await this.loadVisibleApproval(idParam, userId);
    const ref = await TARGETS[row.type as ApprovalType].find(
      this.prisma,
      row.refId,
    );
    const viewerId = BigInt(userId);
    return this.toItem(row, ref, canDecide(row, viewerId, role));
  }

  /** 审批：通过（意见选填）或驳回（理由必填），结论落回被审批对象并通知申请人 */
  async decide(
    userId: string,
    idParam: string,
    dto: DecideApprovalDto,
  ): Promise<ApprovalItem> {
    const operatorId = BigInt(userId);
    const { row: approval, role } = await this.loadVisibleApproval(
      idParam,
      userId,
    );
    const target = TARGETS[approval.type as ApprovalType];
    const comment = dto.comment ?? '';

    // 权限先于状态：无权处理的人无论这张单处理没处理都只会得到 403。
    // 判断顺序与 canDecide 一致，只是把原因拆成三句话说清楚
    if (approval.applicantId === operatorId) {
      throw BizException.forbidden('不能审批自己提交的申请');
    }
    // 指定审批人，或课题组组长本人（组长兜底：审批人被降级或退组后单子仍有人能处理）
    if (approval.approverId !== operatorId && role !== 'owner') {
      throw BizException.forbidden('仅指定的审批人或课题组组长可处理该审批');
    }
    // 以此刻的 role 为准：提交之后被降级为普通成员的审批人不能再批
    if (!isApproverRole(role)) {
      throw BizException.forbidden('审批人需为课题组的组长或管理员');
    }
    if (approval.status !== 'pending') {
      throw BizException.conflict('该审批已处理');
    }
    if (dto.decision === 'rejected' && !comment) {
      throw BizException.param('驳回时必须填写理由');
    }
    const ref = await target.find(this.prisma, approval.refId);
    if (!ref || ref.deleted !== 0) {
      throw BizException.conflict(target.deletedMessage);
    }

    const decidedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      // 1) 原子占位：只有仍是 pending 的审批单才会被处理，并发审批同一张单只有一个能成
      const claimed = await tx.approval.updateMany({
        where: { id: approval.id, status: 'pending', deleted: 0 },
        data: { status: dto.decision, comment, decidedAt },
      });
      if (claimed.count === 0) {
        throw BizException.conflict('该审批已处理');
      }
      // 2) 结论落回对象；落不到说明对象状态已被别处改动，整笔回滚，不让两边不一致
      const settled = await target.settle(tx, approval.refId, dto.decision);
      if (settled === 0) {
        throw BizException.conflict('被审批对象的审批状态已变化，请刷新后重试');
      }
      // 3) 通知申请人，与审批结论同成同败
      const meta = APPROVAL_TYPE_META[approval.type as ApprovalType];
      const operator = await tx.user.findFirstOrThrow({
        where: { id: operatorId, deleted: 0 },
        select: { nickname: true, username: true },
      });
      await this.notifications.pushInTransaction(tx, {
        toUserId: approval.applicantId,
        type:
          dto.decision === 'approved'
            ? 'approval_approved'
            : 'approval_rejected',
        title: `${displayName(operator)} ${dto.decision === 'approved' ? '通过了' : '驳回了'}你提交的${meta.noun}《${subject(ref.title)}》的${meta.label}`,
        refType: 'approval',
        refId: approval.id,
      });
    });

    return this.toItem(
      { ...approval, status: dto.decision, comment, decidedAt },
      ref,
      false,
    );
  }

  // ---------------------------------------------------------------- 内部

  /**
   * 写入一张待审批单并通知审批人（须在事务内调用，与调用方的业务写入同成同败）。
   * submit 与 createInTransaction 都走这里，审批人资格因此只有一处判断。
   */
  private async insertPending(
    tx: Prisma.TransactionClient,
    input: CreateApprovalInTransactionInput,
  ): Promise<bigint> {
    await this.requireApprover(tx, input);
    const meta = APPROVAL_TYPE_META[input.type];
    const applicant = await tx.user.findFirstOrThrow({
      where: { id: input.applicantId, deleted: 0 },
      select: { nickname: true, username: true },
    });
    const created = await tx.approval.create({
      data: {
        teamId: input.teamId,
        type: input.type,
        refType: meta.refType,
        refId: input.refId,
        applicantId: input.applicantId,
        approverId: input.approverId,
        note: input.note ?? '',
      },
      select: { id: true },
    });
    await this.notifications.pushInTransaction(tx, {
      toUserId: input.approverId,
      type: 'approval_submitted',
      title: `${displayName(applicant)} 提交了${meta.noun}《${subject(input.title)}》的${meta.label}，请你处理`,
      refType: 'approval',
      refId: created.id,
    });
    return created.id;
  }

  /** 审批人资格：本组有效成员、角色为组长或管理员、且不是申请人本人；不满足一律 400 */
  private async requireApprover(
    client: Client,
    input: { teamId: bigint; applicantId: bigint; approverId: bigint },
  ): Promise<void> {
    if (input.approverId === input.applicantId) {
      throw BizException.param('审批人不能是申请人本人');
    }
    const membership = await client.teamMember.findFirst({
      where: {
        teamId: input.teamId,
        userId: input.approverId,
        deleted: 0,
      },
      select: { role: true },
    });
    if (!membership || !isApproverRole(membership.role)) {
      throw BizException.param('审批人需为该课题组的组长或管理员');
    }
  }

  /**
   * 取审批单并校验可见性：操作者须是该单所属课题组的有效成员。
   * 不存在、已删除、id 非法与非本组成员一律 404——不向他组泄露审批单是否存在。
   */
  private async loadVisibleApproval(idParam: string, userId: string) {
    const id = parseId(idParam);
    const row = id
      ? await this.prisma.approval.findFirst({
          where: { id, deleted: 0 },
          include: APPROVAL_INCLUDE,
        })
      : null;
    if (!row) {
      throw BizException.notFound('审批不存在');
    }
    const membership = await this.prisma.teamMember.findFirst({
      where: { teamId: row.teamId, userId: BigInt(userId), deleted: 0 },
      select: { role: true },
    });
    // 他组成员与「不存在」同口径 404，不泄露审批单是否存在
    if (!membership) {
      throw BizException.notFound('审批不存在');
    }
    return { row, role: membership.role };
  }

  /** 是否为该课题组的有效成员（红线 9 的团队归属条件） */
  private async isTeamMember(
    client: Client,
    teamId: bigint,
    userId: string,
  ): Promise<boolean> {
    const membership = await client.teamMember.findFirst({
      where: { teamId, userId: BigInt(userId), deleted: 0 },
      select: { id: true },
    });
    return membership !== null;
  }

  /** 提交成功后按完整关系回读一条审批单（提交接口的返回值） */
  private async requireItem(
    approvalId: bigint,
    viewer: bigint,
  ): Promise<ApprovalItem> {
    const row = await this.prisma.approval.findFirstOrThrow({
      where: { id: approvalId, deleted: 0 },
      include: APPROVAL_INCLUDE,
    });
    const [item] = await this.toItems([row], viewer);
    return item;
  }

  /** 把审批单行组装成条目：被审批对象按类型各批量读一次，避免逐条查询 */
  private async toItems(
    rows: ApprovalRow[],
    viewer: bigint,
  ): Promise<ApprovalItem[]> {
    if (rows.length === 0) {
      return [];
    }
    const refs = new Map<string, ApprovalRefRow>();
    for (const type of APPROVAL_TYPES) {
      const ids = rows
        .filter((row) => row.type === type)
        .map((row) => row.refId);
      if (ids.length === 0) {
        continue;
      }
      const found = await TARGETS[type].findMany(this.prisma, ids);
      for (const item of found) {
        refs.set(`${type}:${item.id.toString()}`, item);
      }
    }
    // canDecide 取决于查看者在各课题组的角色（指定审批人，或组长兜底）：一次读出，避免逐条查询
    const teamIds = [...new Set(rows.map((row) => row.teamId))];
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId: viewer, teamId: { in: teamIds }, deleted: 0 },
      select: { teamId: true, role: true },
    });
    const roles = new Map(memberships.map((item) => [item.teamId, item.role]));

    return rows.map((row) =>
      this.toItem(
        row,
        refs.get(`${row.type}:${row.refId.toString()}`) ?? null,
        canDecide(row, viewer, roles.get(row.teamId)),
      ),
    );
  }

  private toItem(
    row: ApprovalRow,
    ref: ApprovalRefRow | null,
    canViewerDecide: boolean,
  ): ApprovalItem {
    return {
      id: toIdString(row.id),
      type: row.type as ApprovalType,
      status: row.status as ApprovalStatus,
      team: { id: toIdString(row.team.id), name: row.team.name },
      ref: {
        type: row.refType as ApprovalRefType,
        id: toIdString(row.refId),
        title: ref?.title ?? '',
        projectId: ref ? toIdString(ref.projectId) : '',
        deleted: !ref || ref.deleted !== 0,
      },
      applicant: {
        id: toIdString(row.applicant.id),
        nickname: row.applicant.nickname,
        avatar: row.applicant.avatar,
      },
      approver: {
        id: toIdString(row.approver.id),
        nickname: row.approver.nickname,
        avatar: row.approver.avatar,
      },
      note: row.note,
      comment: row.comment,
      canDecide: canViewerDecide,
      createdAt: formatDateTime(row.createdAt),
      decidedAt: formatDateTime(row.decidedAt),
    };
  }
}
