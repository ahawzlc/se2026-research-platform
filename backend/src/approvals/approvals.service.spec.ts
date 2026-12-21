import { ApprovalsService } from './approvals.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { PushNotificationInput } from '../notifications/notifications.service';
import type { Prisma } from '@prisma/client';

/** project 表一行（只列审批服务读的列） */
function buildProject(overrides: Record<string, unknown> = {}) {
  return {
    id: 5n,
    name: '校园二手书平台',
    teamId: 7n,
    approvalStatus: 'none',
    deleted: 0,
    ...overrides,
  };
}

/** achievement 表一行（带所属项目） */
function buildAchievement(overrides: Record<string, unknown> = {}) {
  return {
    id: 9n,
    projectId: 5n,
    title: '基于 Vue 的二手书交易系统',
    approvalStatus: 'none',
    deleted: 0,
    project: { teamId: 7n, deleted: 0 },
    ...overrides,
  };
}

/**
 * approval 表一行（带 include 出来的课题组与双方）。
 * 默认：申请人 9（鲍勃）把项目 5 提交给审批人 1（爱丽丝），课题组 7。
 */
function buildApproval(overrides: Record<string, unknown> = {}) {
  return {
    id: 31n,
    teamId: 7n,
    type: 'project_founding',
    refType: 'project',
    refId: 5n,
    applicantId: 9n,
    approverId: 1n,
    status: 'pending',
    note: '请审阅',
    comment: '',
    decidedAt: null,
    createdAt: new Date('2026-12-03T10:00:00Z'),
    updatedAt: new Date('2026-12-03T10:00:00Z'),
    deleted: 0,
    team: { id: 7n, name: 'AI4Science 课题组' },
    applicant: { id: 9n, nickname: '鲍勃', avatar: '' },
    approver: { id: 1n, nickname: '爱丽丝', avatar: '' },
    ...overrides,
  };
}

/** 事务内「占位 / 条件更新」的调用参数；给替身标上签名，断言时才能读到类型化的实参 */
interface UpdateManyArgs {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}
/**
 * @types/jest 的 jest.fn 泛型：<返回类型, 参数元组>；
 * 返回类型写成 Promise，mockResolvedValue 才有对应的类型（它会拆开 Promise）。
 */
const updateMany = () =>
  jest.fn<Promise<{ count: number }>, [UpdateManyArgs]>();

function createService() {
  const tx = {
    approval: { create: jest.fn(), updateMany: updateMany() },
    project: { updateMany: updateMany() },
    achievement: { updateMany: updateMany() },
    teamMember: { findFirst: jest.fn() },
    user: { findFirstOrThrow: jest.fn() },
  };
  const prisma = {
    project: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      updateMany: updateMany(),
    },
    achievement: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      updateMany: updateMany(),
    },
    approval: {
      findFirst: jest.fn(),
      findFirstOrThrow: jest.fn(),
      findMany: jest.fn<Promise<unknown[]>, [Prisma.ApprovalFindManyArgs]>(),
      count: jest.fn<Promise<number>, [Prisma.ApprovalCountArgs]>(),
    },
    teamMember: { findFirst: jest.fn(), findMany: jest.fn() },
    // 交互式事务：直接把 tx 交给回调执行
    $transaction: jest.fn(async (fn: (client: unknown) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const notifications = {
    pushInTransaction: jest.fn<
      Promise<unknown>,
      [unknown, PushNotificationInput]
    >(),
  };
  const service = new ApprovalsService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return { service, prisma, tx, notifications };
}

type ServiceContext = ReturnType<typeof createService>;

async function expectBizError(
  promise: Promise<unknown>,
  code: number,
  message: string,
) {
  await expect(promise).rejects.toMatchObject({ code, message });
}

/** 装配一次「用户 9 提交项目 5 给审批人 1」的默认成功路径 */
function setupSubmit(ctx: ServiceContext) {
  ctx.prisma.project.findFirst.mockResolvedValue(buildProject());
  // 申请人（9）是课题组 7 的有效成员
  ctx.prisma.teamMember.findFirst.mockResolvedValue({ id: 100n });
  ctx.tx.project.updateMany.mockResolvedValue({ count: 1 });
  // 审批人（1）是课题组 7 的管理员
  ctx.tx.teamMember.findFirst.mockResolvedValue({ role: 'admin' });
  ctx.tx.user.findFirstOrThrow.mockResolvedValue({
    nickname: '鲍勃',
    username: 'bob',
  });
  ctx.tx.approval.create.mockResolvedValue({ id: 31n });
  ctx.prisma.approval.findFirstOrThrow.mockResolvedValue(buildApproval());
  ctx.prisma.project.findMany.mockResolvedValue([buildProject()]);
  // 组装条目时要读查看者在各课题组的角色（算 canDecide）
  ctx.prisma.teamMember.findMany.mockResolvedValue([]);
}

/** 装配一次「审批人 1 处理审批单 31」的默认前置读取 */
function setupDecide(
  ctx: ServiceContext,
  options: { approval?: Record<string, unknown>; role?: string } = {},
) {
  ctx.prisma.approval.findFirst.mockResolvedValue(
    buildApproval(options.approval),
  );
  // 操作者（1）是课题组 7 的有效成员，角色默认组长
  ctx.prisma.teamMember.findFirst.mockResolvedValue({
    role: options.role ?? 'owner',
  });
  ctx.prisma.project.findFirst.mockResolvedValue(buildProject());
}

const SUBMIT_DTO = {
  type: 'project_founding' as const,
  refId: '5',
  approverId: '1',
  note: '请审阅',
};

describe('ApprovalsService.submit', () => {
  it('同一事务内：对象占位为 pending → 写审批单 → 通知审批人，返回审批单结构', async () => {
    const ctx = createService();
    setupSubmit(ctx);

    const result = await ctx.service.submit('9', SUBMIT_DTO);

    // 占位：只有仍是 none / rejected 的对象才会转 pending
    expect(ctx.tx.project.updateMany).toHaveBeenCalledWith({
      where: {
        id: 5n,
        deleted: 0,
        approvalStatus: { in: ['none', 'rejected'] },
      },
      data: { approvalStatus: 'pending' },
    });
    expect(ctx.tx.approval.create).toHaveBeenCalledWith({
      data: {
        teamId: 7n,
        type: 'project_founding',
        refType: 'project',
        refId: 5n,
        applicantId: 9n,
        approverId: 1n,
        note: '请审阅',
      },
      select: { id: true },
    });
    expect(ctx.notifications.pushInTransaction).toHaveBeenCalledWith(ctx.tx, {
      toUserId: 1n,
      type: 'approval_submitted',
      title: '鲍勃 提交了项目《校园二手书平台》的立项审批，请你处理',
      refType: 'approval',
      refId: 31n,
    });
    expect(ctx.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      id: '31',
      type: 'project_founding',
      status: 'pending',
      team: { id: '7', name: 'AI4Science 课题组' },
      ref: {
        type: 'project',
        id: '5',
        title: '校园二手书平台',
        projectId: '5',
        deleted: false,
      },
      applicant: { id: '9', nickname: '鲍勃', avatar: '' },
      approver: { id: '1', nickname: '爱丽丝', avatar: '' },
      note: '请审阅',
      comment: '',
      // 相对调用者（申请人）计算：申请人不能审批自己的单
      canDecide: false,
      createdAt: '2026-12-03 18:00:00',
      decidedAt: '',
    });
  });

  it('成果提交：走 achievement 表，ref.projectId 是它挂靠的项目，文案换成「成果」「上报审批」', async () => {
    const ctx = createService();
    ctx.prisma.project.findMany.mockResolvedValue([]);
    ctx.prisma.achievement.findFirst.mockResolvedValue(buildAchievement());
    ctx.prisma.achievement.findMany.mockResolvedValue([buildAchievement()]);
    ctx.prisma.teamMember.findFirst.mockResolvedValue({ id: 100n });
    ctx.prisma.teamMember.findMany.mockResolvedValue([]);
    ctx.tx.achievement.updateMany.mockResolvedValue({ count: 1 });
    ctx.tx.teamMember.findFirst.mockResolvedValue({ role: 'owner' });
    ctx.tx.user.findFirstOrThrow.mockResolvedValue({
      nickname: '鲍勃',
      username: 'bob',
    });
    ctx.tx.approval.create.mockResolvedValue({ id: 32n });
    ctx.prisma.approval.findFirstOrThrow.mockResolvedValue(
      buildApproval({
        id: 32n,
        type: 'achievement_report',
        refType: 'achievement',
        refId: 9n,
      }),
    );

    const result = await ctx.service.submit('9', {
      type: 'achievement_report',
      refId: '9',
      approverId: '1',
    });

    expect(ctx.tx.achievement.updateMany).toHaveBeenCalledWith({
      where: {
        id: 9n,
        deleted: 0,
        approvalStatus: { in: ['none', 'rejected'] },
      },
      data: { approvalStatus: 'pending' },
    });
    // 项目表完全没被碰：对象表由审批类型决定
    expect(ctx.tx.project.updateMany).not.toHaveBeenCalled();
    expect(ctx.tx.approval.create).toHaveBeenCalledWith({
      data: {
        teamId: 7n,
        type: 'achievement_report',
        refType: 'achievement',
        refId: 9n,
        applicantId: 9n,
        approverId: 1n,
        note: '',
      },
      select: { id: true },
    });
    expect(ctx.notifications.pushInTransaction).toHaveBeenCalledWith(ctx.tx, {
      toUserId: 1n,
      type: 'approval_submitted',
      title: '鲍勃 提交了成果《基于 Vue 的二手书交易系统》的上报审批，请你处理',
      refType: 'approval',
      refId: 32n,
    });
    expect(result.ref).toEqual({
      type: 'achievement',
      id: '9',
      title: '基于 Vue 的二手书交易系统',
      projectId: '5',
      deleted: false,
    });
  });

  it('被驳回后重提：对象是 rejected 也能占位', async () => {
    const ctx = createService();
    setupSubmit(ctx);
    ctx.prisma.project.findFirst.mockResolvedValue(
      buildProject({ approvalStatus: 'rejected' }),
    );

    await ctx.service.submit('9', SUBMIT_DTO);

    const [claim] = ctx.tx.project.updateMany.mock.calls[0];
    expect(claim.where).toEqual({
      id: 5n,
      deleted: 0,
      approvalStatus: { in: ['none', 'rejected'] },
    });
    expect(ctx.tx.approval.create).toHaveBeenCalledTimes(1);
  });

  it('对象不存在 / 已删除 → 404「项目不存在」，不进事务', async () => {
    const ctx = createService();
    ctx.prisma.project.findFirst.mockResolvedValue(null);
    await expectBizError(
      ctx.service.submit('9', SUBMIT_DTO),
      404,
      '项目不存在',
    );

    ctx.prisma.project.findFirst.mockResolvedValue(
      buildProject({ deleted: 1 }),
    );
    await expectBizError(
      ctx.service.submit('9', SUBMIT_DTO),
      404,
      '项目不存在',
    );
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('成果的所属项目已删除 → 404「成果不存在」（成果自己那行还在也不行）', async () => {
    const ctx = createService();
    ctx.prisma.achievement.findFirst.mockResolvedValue(
      buildAchievement({ project: { teamId: 7n, deleted: 1 } }),
    );

    await expectBizError(
      ctx.service.submit('9', {
        type: 'achievement_report',
        refId: '9',
        approverId: '1',
      }),
      404,
      '成果不存在',
    );
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('申请人不是对象所属课题组的成员 → 与不存在同口径 404，不泄露对象存在', async () => {
    const ctx = createService();
    setupSubmit(ctx);
    ctx.prisma.teamMember.findFirst.mockResolvedValue(null);

    await expectBizError(
      ctx.service.submit('9', SUBMIT_DTO),
      404,
      '项目不存在',
    );
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('对象已是审批中 / 已通过 → 409，文案区分两种原因', async () => {
    const ctx = createService();
    setupSubmit(ctx);
    ctx.prisma.teamMember.findFirst.mockResolvedValue({ id: 100n });

    ctx.prisma.project.findFirst.mockResolvedValue(
      buildProject({ approvalStatus: 'pending' }),
    );
    await expectBizError(
      ctx.service.submit('9', SUBMIT_DTO),
      409,
      '该项目已在审批中',
    );

    ctx.prisma.project.findFirst.mockResolvedValue(
      buildProject({ approvalStatus: 'approved' }),
    );
    await expectBizError(
      ctx.service.submit('9', SUBMIT_DTO),
      409,
      '该项目已通过审批，不能再次提交',
    );
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('并发重复提交：事务外读到 none、事务内占位失败 → 409，不写审批单也不发通知', async () => {
    const ctx = createService();
    setupSubmit(ctx);
    ctx.tx.project.updateMany.mockResolvedValue({ count: 0 });

    await expectBizError(
      ctx.service.submit('9', SUBMIT_DTO),
      409,
      '该项目已在审批中',
    );
    expect(ctx.tx.approval.create).not.toHaveBeenCalled();
    expect(ctx.notifications.pushInTransaction).not.toHaveBeenCalled();
  });

  it('审批人资格：普通成员 / 不是本组成员 → 400，不写审批单、不发通知', async () => {
    const ctx = createService();
    setupSubmit(ctx);

    ctx.tx.teamMember.findFirst.mockResolvedValue({ role: 'member' });
    await expectBizError(
      ctx.service.submit('9', SUBMIT_DTO),
      400,
      '审批人需为该课题组的组长或管理员',
    );

    ctx.tx.teamMember.findFirst.mockResolvedValue(null);
    await expectBizError(
      ctx.service.submit('9', SUBMIT_DTO),
      400,
      '审批人需为该课题组的组长或管理员',
    );
    expect(ctx.tx.approval.create).not.toHaveBeenCalled();
    expect(ctx.notifications.pushInTransaction).not.toHaveBeenCalled();
  });

  it('组长与管理员都可以当审批人', async () => {
    for (const role of ['owner', 'admin']) {
      const ctx = createService();
      setupSubmit(ctx);
      ctx.tx.teamMember.findFirst.mockResolvedValue({ role });

      await ctx.service.submit('9', SUBMIT_DTO);

      expect(ctx.tx.approval.create).toHaveBeenCalledTimes(1);
    }
  });

  it('审批人是申请人本人 → 400，且不再查成员关系', async () => {
    const ctx = createService();
    setupSubmit(ctx);

    await expectBizError(
      ctx.service.submit('9', { ...SUBMIT_DTO, approverId: '9' }),
      400,
      '审批人不能是申请人本人',
    );
    // 本人这一条先于角色判断：连审批人的成员行都不用查
    expect(ctx.tx.teamMember.findFirst).not.toHaveBeenCalled();
    expect(ctx.tx.approval.create).not.toHaveBeenCalled();
  });

  it('通知标题：称呼昵称为空时回退登录名；对象名称超 60 字符截断并以省略号结尾', async () => {
    const ctx = createService();
    const longName = '甲'.repeat(80);
    setupSubmit(ctx);
    ctx.prisma.project.findFirst.mockResolvedValue(
      buildProject({ name: longName }),
    );
    ctx.tx.user.findFirstOrThrow.mockResolvedValue({
      nickname: '',
      username: 'bob',
    });

    await ctx.service.submit('9', SUBMIT_DTO);

    const [, input] = ctx.notifications.pushInTransaction.mock.calls[0];
    const title: string = input.title;
    expect(title.startsWith('bob 提交了项目《')).toBe(true);
    expect(title).toContain(`${'甲'.repeat(59)}…`);
    expect(title).not.toContain('甲'.repeat(60));
    expect(title.endsWith('》的立项审批，请你处理')).toBe(true);
    expect(title.length).toBeLessThanOrEqual(200);
  });
});

describe('ApprovalsService.createInTransaction', () => {
  it('在调用方事务内写审批单并通知审批人，不对对象做占位、不另起事务', async () => {
    const ctx = createService();
    ctx.tx.teamMember.findFirst.mockResolvedValue({ role: 'owner' });
    ctx.tx.user.findFirstOrThrow.mockResolvedValue({
      nickname: '鲍勃',
      username: 'bob',
    });
    ctx.tx.approval.create.mockResolvedValue({ id: 40n });

    await ctx.service.createInTransaction(ctx.tx as never, {
      type: 'project_founding',
      refId: 50n,
      title: '刚建的项目',
      teamId: 7n,
      applicantId: 9n,
      approverId: 1n,
    });

    expect(ctx.tx.project.updateMany).not.toHaveBeenCalled();
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    expect(ctx.tx.approval.create).toHaveBeenCalledWith({
      data: {
        teamId: 7n,
        type: 'project_founding',
        refType: 'project',
        refId: 50n,
        applicantId: 9n,
        approverId: 1n,
        note: '',
      },
      select: { id: true },
    });
    expect(ctx.notifications.pushInTransaction).toHaveBeenCalledWith(ctx.tx, {
      toUserId: 1n,
      type: 'approval_submitted',
      title: '鲍勃 提交了项目《刚建的项目》的立项审批，请你处理',
      refType: 'approval',
      refId: 40n,
    });
  });

  it('审批人资格不符 → 400 抛给调用方（调用方的事务随之回滚），不写任何东西', async () => {
    const ctx = createService();
    ctx.tx.teamMember.findFirst.mockResolvedValue({ role: 'member' });

    await expectBizError(
      ctx.service.createInTransaction(ctx.tx as never, {
        type: 'project_founding',
        refId: 50n,
        title: '刚建的项目',
        teamId: 7n,
        applicantId: 9n,
        approverId: 1n,
      }),
      400,
      '审批人需为该课题组的组长或管理员',
    );
    expect(ctx.tx.approval.create).not.toHaveBeenCalled();
    expect(ctx.notifications.pushInTransaction).not.toHaveBeenCalled();
  });
});

describe('ApprovalsService.decide', () => {
  function setupSuccess(ctx: ServiceContext) {
    setupDecide(ctx);
    ctx.tx.approval.updateMany.mockResolvedValue({ count: 1 });
    ctx.tx.project.updateMany.mockResolvedValue({ count: 1 });
    ctx.tx.user.findFirstOrThrow.mockResolvedValue({
      nickname: '爱丽丝',
      username: 'alice',
    });
  }

  it('通过：审批单占位 → 结论落回对象 → 通知申请人，同一事务', async () => {
    const ctx = createService();
    setupSuccess(ctx);

    const result = await ctx.service.decide('1', '31', {
      decision: 'approved',
      comment: '材料齐全，同意立项',
    });

    // 防双批：只有仍是 pending 的审批单才会被处理（读 mock.calls 显式断言，
    // 避免 expect.any(Date) 触发 no-unsafe-assignment）
    const [claim] = ctx.tx.approval.updateMany.mock.calls[0];
    expect(claim.where).toEqual({ id: 31n, status: 'pending', deleted: 0 });
    expect(claim.data).toMatchObject({
      status: 'approved',
      comment: '材料齐全，同意立项',
    });
    expect(claim.data.decidedAt).toBeInstanceOf(Date);
    expect(ctx.tx.project.updateMany).toHaveBeenCalledWith({
      where: { id: 5n, deleted: 0, approvalStatus: 'pending' },
      data: { approvalStatus: 'approved' },
    });
    expect(ctx.notifications.pushInTransaction).toHaveBeenCalledWith(ctx.tx, {
      toUserId: 9n,
      type: 'approval_approved',
      title: '爱丽丝 通过了你提交的项目《校园二手书平台》的立项审批',
      refType: 'approval',
      refId: 31n,
    });
    expect(ctx.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      id: '31',
      status: 'approved',
      comment: '材料齐全，同意立项',
      canDecide: false,
    });
    expect(result.decidedAt).not.toBe('');
  });

  it('通过时意见可省略：comment 落空串', async () => {
    const ctx = createService();
    setupSuccess(ctx);

    const result = await ctx.service.decide('1', '31', {
      decision: 'approved',
    });

    const [claim] = ctx.tx.approval.updateMany.mock.calls[0];
    expect(claim.data).toMatchObject({ status: 'approved', comment: '' });
    expect(result.comment).toBe('');
  });

  it('驳回：状态与理由落库，对象转 rejected，通知申请人', async () => {
    const ctx = createService();
    setupSuccess(ctx);

    const result = await ctx.service.decide('1', '31', {
      decision: 'rejected',
      comment: '研究目标不清晰',
    });

    const [claim] = ctx.tx.approval.updateMany.mock.calls[0];
    expect(claim.data).toMatchObject({
      status: 'rejected',
      comment: '研究目标不清晰',
    });
    expect(ctx.tx.project.updateMany).toHaveBeenCalledWith({
      where: { id: 5n, deleted: 0, approvalStatus: 'pending' },
      data: { approvalStatus: 'rejected' },
    });
    expect(ctx.notifications.pushInTransaction).toHaveBeenCalledWith(ctx.tx, {
      toUserId: 9n,
      type: 'approval_rejected',
      title: '爱丽丝 驳回了你提交的项目《校园二手书平台》的立项审批',
      refType: 'approval',
      refId: 31n,
    });
    expect(result).toMatchObject({
      status: 'rejected',
      comment: '研究目标不清晰',
    });
  });

  it('驳回未填理由 → 400，不进事务', async () => {
    const ctx = createService();
    setupSuccess(ctx);

    await expectBizError(
      ctx.service.decide('1', '31', { decision: 'rejected' }),
      400,
      '驳回时必须填写理由',
    );
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('非指定审批人：本组普通成员、非指定的管理员 → 403；且权限先于状态——单子已处理也只得到 403', async () => {
    for (const role of ['member', 'admin']) {
      const ctx = createService();
      setupDecide(ctx);
      // 操作者（2）不是这张单的指定审批人（审批人是 1）
      ctx.prisma.teamMember.findFirst.mockResolvedValue({ role });

      await expectBizError(
        ctx.service.decide('2', '31', { decision: 'approved' }),
        403,
        '仅指定的审批人或课题组组长可处理该审批',
      );

      // 即使单子已经处理过、操作者还是管理员，只要不是指定的那个人就是 403
      ctx.prisma.approval.findFirst.mockResolvedValue(
        buildApproval({ status: 'approved' }),
      );
      await expectBizError(
        ctx.service.decide('2', '31', { decision: 'approved' }),
        403,
        '仅指定的审批人或课题组组长可处理该审批',
      );
      expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
    }
  });

  it('组长兜底：不是指定审批人的组长也能处理（审批人被降级或退组后单子不至于卡死）', async () => {
    const ctx = createService();
    setupSuccess(ctx);
    // 操作者（2）是课题组 7 的组长，但这张单指定的是审批人 1
    ctx.prisma.teamMember.findFirst.mockResolvedValue({ role: 'owner' });

    const result = await ctx.service.decide('2', '31', {
      decision: 'approved',
    });

    expect(result.status).toBe('approved');
    // 通知申请人的人是实际处理的组长
    const [, input] = ctx.notifications.pushInTransaction.mock.calls[0];
    expect(input.title).toBe(
      '爱丽丝 通过了你提交的项目《校园二手书平台》的立项审批',
    );
  });

  it('不能批自己提交的单：申请人即使身为组长也 403（否则「审批人不能是本人」会被组长身份绕过）', async () => {
    const ctx = createService();
    setupSuccess(ctx);
    // 申请人（9）自己来批，且是课题组 7 的组长
    ctx.prisma.teamMember.findFirst.mockResolvedValue({ role: 'owner' });

    await expectBizError(
      ctx.service.decide('9', '31', { decision: 'approved' }),
      403,
      '不能审批自己提交的申请',
    );
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('指定审批人提交后被降为普通成员 → 403（以此刻的 role 为准）', async () => {
    const ctx = createService();
    setupSuccess(ctx);
    ctx.prisma.teamMember.findFirst.mockResolvedValue({ role: 'member' });

    await expectBizError(
      ctx.service.decide('1', '31', { decision: 'approved' }),
      403,
      '审批人需为课题组的组长或管理员',
    );
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('已处理 → 409', async () => {
    const ctx = createService();
    setupSuccess(ctx);
    ctx.prisma.approval.findFirst.mockResolvedValue(
      buildApproval({ status: 'rejected' }),
    );

    await expectBizError(
      ctx.service.decide('1', '31', { decision: 'approved' }),
      409,
      '该审批已处理',
    );
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('他组成员 / 不存在 / id 非法 → 一律 404，不泄露审批单是否存在', async () => {
    const ctx = createService();
    setupSuccess(ctx);

    ctx.prisma.teamMember.findFirst.mockResolvedValue(null);
    await expectBizError(
      ctx.service.decide('8', '31', { decision: 'approved' }),
      404,
      '审批不存在',
    );

    ctx.prisma.approval.findFirst.mockResolvedValue(null);
    await expectBizError(
      ctx.service.decide('1', '31', { decision: 'approved' }),
      404,
      '审批不存在',
    );

    ctx.prisma.approval.findFirst.mockClear();
    await expectBizError(
      ctx.service.decide('1', 'abc', { decision: 'approved' }),
      404,
      '审批不存在',
    );
    expect(ctx.prisma.approval.findFirst).not.toHaveBeenCalled();
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('被审批对象在提交后被删除 → 409，不进事务', async () => {
    const ctx = createService();
    setupSuccess(ctx);
    ctx.prisma.project.findFirst.mockResolvedValue(
      buildProject({ deleted: 1, approvalStatus: 'pending' }),
    );

    await expectBizError(
      ctx.service.decide('1', '31', { decision: 'approved' }),
      409,
      '项目已删除，无法审批',
    );
    expect(ctx.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('并发双批的落败方：审批单占位影响行数为 0 → 409，不动对象、不发通知', async () => {
    const ctx = createService();
    setupSuccess(ctx);
    ctx.tx.approval.updateMany.mockResolvedValue({ count: 0 });

    await expectBizError(
      ctx.service.decide('1', '31', { decision: 'approved' }),
      409,
      '该审批已处理',
    );
    expect(ctx.tx.project.updateMany).not.toHaveBeenCalled();
    expect(ctx.notifications.pushInTransaction).not.toHaveBeenCalled();
  });

  it('结论落不回对象（对象状态已被别处改动）→ 409，不发通知（整笔随事务回滚）', async () => {
    const ctx = createService();
    setupSuccess(ctx);
    ctx.tx.project.updateMany.mockResolvedValue({ count: 0 });

    await expectBizError(
      ctx.service.decide('1', '31', { decision: 'approved' }),
      409,
      '被审批对象的审批状态已变化，请刷新后重试',
    );
    expect(ctx.notifications.pushInTransaction).not.toHaveBeenCalled();
  });

  it('成果审批：结论落回 achievement，对象被删时文案是「成果」', async () => {
    const ctx = createService();
    setupSuccess(ctx);
    ctx.prisma.approval.findFirst.mockResolvedValue(
      buildApproval({
        type: 'achievement_report',
        refType: 'achievement',
        refId: 9n,
      }),
    );
    ctx.prisma.achievement.findFirst.mockResolvedValue(
      buildAchievement({ approvalStatus: 'pending' }),
    );
    ctx.tx.achievement.updateMany.mockResolvedValue({ count: 1 });

    await ctx.service.decide('1', '31', { decision: 'approved' });

    expect(ctx.tx.achievement.updateMany).toHaveBeenCalledWith({
      where: { id: 9n, deleted: 0, approvalStatus: 'pending' },
      data: { approvalStatus: 'approved' },
    });
    expect(ctx.tx.project.updateMany).not.toHaveBeenCalled();

    // 提交之后成果被删除：不能再批，文案说的是「成果」
    ctx.prisma.achievement.findFirst.mockResolvedValue(
      buildAchievement({ deleted: 1, approvalStatus: 'pending' }),
    );
    await expectBizError(
      ctx.service.decide('1', '31', { decision: 'approved' }),
      409,
      '成果已删除，无法审批',
    );
  });
});

describe('ApprovalsService.list', () => {
  /** 用户 1 所在的课题组与角色：listUserTeamIds 一次，组装时查角色一次 */
  function setupTeams(ctx: ServiceContext, role = 'owner') {
    ctx.prisma.teamMember.findMany
      .mockResolvedValueOnce([{ teamId: 7n }])
      .mockResolvedValueOnce([{ teamId: 7n, role }]);
  }

  it('inbox（默认）：按「指定给我」过滤，条目带对象摘要，待我审批的单 canDecide=true', async () => {
    const ctx = createService();
    setupTeams(ctx, 'owner');
    ctx.prisma.approval.count.mockResolvedValue(1);
    ctx.prisma.approval.findMany.mockResolvedValue([buildApproval()]);
    ctx.prisma.project.findMany.mockResolvedValue([buildProject()]);

    const result = await ctx.service.list('1', { box: 'inbox' });

    const [query] = ctx.prisma.approval.findMany.mock.calls[0];
    expect(query).toMatchObject({
      where: { deleted: 0, teamId: { in: [7n] }, approverId: 1n },
      orderBy: { id: 'desc' },
      skip: 0,
      take: 20,
    });
    // 条目要带出课题组与申请双方：三组关系随查询一起取
    expect(Object.keys(query.include as object).sort()).toEqual([
      'applicant',
      'approver',
      'team',
    ]);
    expect(ctx.prisma.approval.count).toHaveBeenCalledWith({
      where: { deleted: 0, teamId: { in: [7n] }, approverId: 1n },
    });
    expect(result).toMatchObject({ total: 1, page: 1, size: 20 });
    expect(result.list[0]).toMatchObject({
      id: '31',
      status: 'pending',
      canDecide: true,
      ref: { type: 'project', id: '5', title: '校园二手书平台' },
    });
  });

  it('outbox：按「我发起的」过滤', async () => {
    const ctx = createService();
    // 申请人视角：先读「我加入的课题组」，再读「我在这些组的角色」（各一次）
    ctx.prisma.teamMember.findMany
      .mockResolvedValueOnce([{ teamId: 7n }])
      .mockResolvedValueOnce([{ teamId: 7n, role: 'member' }]);
    ctx.prisma.approval.count.mockResolvedValue(1);
    ctx.prisma.approval.findMany.mockResolvedValue([buildApproval()]);
    ctx.prisma.project.findMany.mockResolvedValue([buildProject()]);

    const result = await ctx.service.list('9', { box: 'outbox' });

    expect(ctx.prisma.approval.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { deleted: 0, teamId: { in: [7n] }, applicantId: 9n },
      }),
    );
    // 我发起的单我自己不能批
    expect(result.list[0]?.canDecide).toBe(false);
  });

  it('status 筛选：逗号多值进 where；空数组等同不筛', async () => {
    const ctx = createService();
    setupTeams(ctx);
    ctx.prisma.approval.count.mockResolvedValue(0);
    ctx.prisma.approval.findMany.mockResolvedValue([]);

    await ctx.service.list('1', {
      box: 'inbox',
      status: ['approved', 'rejected'],
    });
    expect(ctx.prisma.approval.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          deleted: 0,
          teamId: { in: [7n] },
          approverId: 1n,
          status: { in: ['approved', 'rejected'] },
        },
      }),
    );

    await ctx.service.list('1', { box: 'inbox', status: [] });
    expect(ctx.prisma.approval.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { deleted: 0, teamId: { in: [7n] }, approverId: 1n },
      }),
    );
  });

  it('分页：page / size 换算成 skip / take', async () => {
    const ctx = createService();
    setupTeams(ctx);
    ctx.prisma.approval.count.mockResolvedValue(0);
    ctx.prisma.approval.findMany.mockResolvedValue([]);

    const result = await ctx.service.list('1', {
      box: 'inbox',
      page: 3,
      size: 5,
    });

    expect(ctx.prisma.approval.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 10, take: 5 }),
    );
    expect(result).toMatchObject({ page: 3, size: 5 });
  });

  it('没有加入任何课题组 → 空列表，不查审批单', async () => {
    const ctx = createService();
    ctx.prisma.teamMember.findMany.mockResolvedValue([]);

    const result = await ctx.service.list('1', { box: 'inbox' });

    expect(result).toEqual({ list: [], total: 0, page: 1, size: 20 });
    expect(ctx.prisma.approval.findMany).not.toHaveBeenCalled();
    expect(ctx.prisma.approval.count).not.toHaveBeenCalled();
  });

  it('混合类型：项目与成果各批量读一次（不逐条查）；已处理、被降级、不是申请人的单 canDecide 按权限计算', async () => {
    const ctx = createService();
    setupTeams(ctx, 'member');
    ctx.prisma.approval.count.mockResolvedValue(3);
    ctx.prisma.approval.findMany.mockResolvedValue([
      buildApproval(),
      buildApproval({
        id: 30n,
        type: 'achievement_report',
        refType: 'achievement',
        refId: 9n,
      }),
      buildApproval({ id: 29n, status: 'approved', refId: 6n }),
    ]);
    ctx.prisma.project.findMany.mockResolvedValue([
      buildProject(),
      buildProject({ id: 6n, name: '另一个项目' }),
    ]);
    ctx.prisma.achievement.findMany.mockResolvedValue([buildAchievement()]);

    const result = await ctx.service.list('1', { box: 'inbox' });

    expect(ctx.prisma.project.findMany).toHaveBeenCalledTimes(1);
    expect(ctx.prisma.project.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [5n, 6n] } } }),
    );
    expect(ctx.prisma.achievement.findMany).toHaveBeenCalledTimes(1);
    expect(ctx.prisma.achievement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [9n] } } }),
    );
    expect(result.list.map((item) => item.ref.type)).toEqual([
      'project',
      'achievement',
      'project',
    ]);
    // 审批人已被降级为普通成员：三张单都不能批
    expect(result.list.map((item) => item.canDecide)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('对象在提交后被删除：ref.deleted=true、标题仍在；对象行缺失：标题与项目 id 为空串', async () => {
    const ctx = createService();
    setupTeams(ctx);
    ctx.prisma.approval.count.mockResolvedValue(2);
    ctx.prisma.approval.findMany.mockResolvedValue([
      buildApproval({ refId: 5n }),
      buildApproval({ id: 30n, refId: 999n }),
    ]);
    ctx.prisma.project.findMany.mockResolvedValue([
      buildProject({ deleted: 1 }),
    ]);

    const result = await ctx.service.list('1', { box: 'inbox' });

    expect(result.list[0]?.ref).toMatchObject({
      deleted: true,
      title: '校园二手书平台',
    });
    expect(result.list[1]?.ref).toMatchObject({
      deleted: true,
      title: '',
      projectId: '',
    });
  });

  it('teamId 是本人所在组：count 与 findMany 都限定到该组（Issue #139）', async () => {
    const ctx = createService();
    // 用户 1 同时在课题组 7 与 9：先读「我加入的课题组」，再读我在这些组的角色
    ctx.prisma.teamMember.findMany
      .mockResolvedValueOnce([{ teamId: 7n }, { teamId: 9n }])
      .mockResolvedValueOnce([{ teamId: 7n, role: 'owner' }]);
    ctx.prisma.approval.count.mockResolvedValue(1);
    ctx.prisma.approval.findMany.mockResolvedValue([buildApproval()]);
    ctx.prisma.project.findMany.mockResolvedValue([buildProject()]);

    const result = await ctx.service.list('1', {
      box: 'inbox',
      teamId: '7',
    });

    const where = { deleted: 0, teamId: 7n, approverId: 1n };
    expect(ctx.prisma.approval.count).toHaveBeenCalledWith({ where });
    expect(ctx.prisma.approval.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where }),
    );
    expect(result).toMatchObject({ total: 1, page: 1, size: 20 });
  });

  it.each(['8', 'abc'])(
    'teamId=%s 不是本人所在组或非法：空页，不查审批单（Issue #139）',
    async (teamId) => {
      const ctx = createService();
      ctx.prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);

      const result = await ctx.service.list('1', {
        box: 'inbox',
        teamId,
        page: 2,
        size: 5,
      });

      expect(result).toEqual({ list: [], total: 0, page: 2, size: 5 });
      expect(ctx.prisma.approval.count).not.toHaveBeenCalled();
      expect(ctx.prisma.approval.findMany).not.toHaveBeenCalled();
      // 早退：只读了「我加入的课题组」，不再读角色
      expect(ctx.prisma.teamMember.findMany).toHaveBeenCalledTimes(1);
    },
  );
});

describe('ApprovalsService.detail', () => {
  it('本组成员可见；查看者是指定审批人且仍是组长 / 管理员时 canDecide=true', async () => {
    for (const role of ['owner', 'admin']) {
      const ctx = createService();
      setupDecide(ctx, { role });
      ctx.prisma.teamMember.findFirst.mockResolvedValue({ role });

      const result = await ctx.service.detail('1', '31');

      expect(result).toMatchObject({
        id: '31',
        canDecide: true,
        note: '请审阅',
        comment: '',
        decidedAt: '',
      });
    }
  });

  it('canDecide 按权限逐项计算：已处理 / 被降级 / 非指定的管理员 / 申请人本人 都是 false，非指定的组长是 true', async () => {
    const approved = createService();
    setupDecide(approved, { approval: buildApproval({ status: 'approved' }) });
    expect((await approved.service.detail('1', '31')).canDecide).toBe(false);

    const demoted = createService();
    setupDecide(demoted, { role: 'member' });
    expect((await demoted.service.detail('1', '31')).canDecide).toBe(false);

    // 本组的管理员，但这张单指定的不是他
    const otherAdmin = createService();
    setupDecide(otherAdmin, { role: 'admin' });
    expect((await otherAdmin.service.detail('2', '31')).canDecide).toBe(false);

    // 申请人本人（即使是组长）不能批自己的单
    const applicant = createService();
    setupDecide(applicant, { role: 'owner' });
    expect((await applicant.service.detail('9', '31')).canDecide).toBe(false);

    // 不是指定审批人的组长：可以兜底处理
    const owner = createService();
    setupDecide(owner, { role: 'owner' });
    expect((await owner.service.detail('2', '31')).canDecide).toBe(true);
  });

  it('他组成员与不存在同口径 404', async () => {
    const ctx = createService();
    setupDecide(ctx);
    ctx.prisma.teamMember.findFirst.mockResolvedValue(null);

    await expectBizError(ctx.service.detail('8', '31'), 404, '审批不存在');

    ctx.prisma.approval.findFirst.mockResolvedValue(null);
    await expectBizError(ctx.service.detail('1', '31'), 404, '审批不存在');
  });
});
