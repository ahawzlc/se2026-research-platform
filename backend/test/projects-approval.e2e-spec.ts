import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ActivityService } from '../src/activity/activity.service';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { API_PREFIX } from '../src/common/result';

/** 统一返回体形状，避免在断言里到处出现 any */
interface Envelope<T> {
  code: number;
  message: string;
  data: T | null;
}

function envelope<T>(res: { body: unknown }): Envelope<T> {
  return res.body as Envelope<T>;
}

/** Swagger 文档里断言用到的最小形状 */
interface DocSchema {
  required?: string[];
  properties?: Record<string, { type?: string; enum?: unknown[] }>;
}

/** project 表一行（toProjectItem 与事务返回共用） */
function projectRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 5n,
    teamId: 7n,
    name: '校园二手书平台',
    description: '',
    status: 'planning',
    approvalStatus: 'none',
    startDate: null,
    endDate: null,
    createdAt: new Date('2026-12-05T10:00:00Z'),
    deleted: 0,
    ...overrides,
  };
}

/**
 * 项目立项审批 HTTP 层验收（线②，卡 A-2）：真实 JWT / DTO / Service，替身数据库。
 *
 * 覆盖单测够不到的三层：
 *   - 鉴权：创建项目 / 建任务 / 建里程碑 / 删项目未登录一律 401；
 *   - DTO：submitApproval 布尔、approverId 形态、多余字段经真实 ValidationPipe 生效；
 *   - 组装：项目条目带出 approvalStatus、审批单与项目同事务创建、通知写给审批人。
 * SQL 行为（同事务原子性、真库里的拦截与重提全链）由
 * test/integration/projects-approval.int-spec.ts 在真库验证。
 */
describe('项目立项审批 (e2e)', () => {
  let app: INestApplication<App>;
  /** 项目创建者（用户 9，组长）与审批人（用户 2，管理员）的令牌 */
  let creatorToken: string;

  /** 事务内的替身：写操作都发生在这里 */
  const tx = {
    project: { create: jest.fn<Promise<unknown>, [unknown]>() },
    projectMember: { create: jest.fn<Promise<unknown>, [unknown]>() },
    task: {
      create: jest.fn<Promise<unknown>, [unknown]>(),
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
    },
    taskAssignee: {
      findMany: jest.fn<Promise<unknown[]>, [unknown]>().mockResolvedValue([]),
      create: jest.fn<Promise<unknown>, [unknown]>(),
      update: jest.fn<Promise<unknown>, [unknown]>(),
    },
    milestone: { create: jest.fn<Promise<unknown>, [unknown]>() },
    approval: { create: jest.fn<Promise<unknown>, [unknown]>() },
    // 事务内查「审批人资格」；事务外的成员查询是另一个替身，两边返回值不串
    teamMember: { findFirst: jest.fn<Promise<unknown>, [unknown]>() },
    user: { findFirstOrThrow: jest.fn<Promise<unknown>, [unknown]>() },
    // 建审批单会在同一事务里经真实的 NotificationsService 写通知
    notification: {
      create: jest.fn<Promise<unknown>, [{ data: Record<string, unknown> }]>(),
    },
  };
  const prisma = {
    // MeetingSummaryService.onModuleInit 会 updateMany 重置 pending 纪要，
    // 不 mock 会在 e2e 启动日志里刷 ERROR。
    meeting: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    project: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
      count: jest.fn<Promise<number>, [unknown]>(),
      update: jest.fn<Promise<unknown>, [unknown]>(),
      create: tx.project.create,
    },
    projectMember: {
      create: tx.projectMember.create,
      count: jest.fn<Promise<number>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
    },
    milestone: {
      create: tx.milestone.create,
      groupBy: jest.fn<Promise<unknown[]>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    task: {
      create: tx.task.create,
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      groupBy: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    approval: { create: tx.approval.create },
    // 事务外：创建人是否本组成员（findFirst）、我加入的课题组（findMany）
    teamMember: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
    },
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const activity = {
    recordInTransaction: jest.fn<Promise<void>, [unknown, unknown]>(),
    recordOnce: jest.fn<Promise<boolean>, [unknown, unknown]>(),
    revoke: jest.fn<Promise<void>, [unknown, unknown]>(),
  };

  /** 带登录态的请求（请求头必须设在具体的请求实例上） */
  function api(token: string | null) {
    const server = app.getHttpServer();
    const auth = (req: request.Test) =>
      token === null ? req : req.set('Authorization', `Bearer ${token}`);
    return {
      getProjects: (path: string) =>
        auth(request(server).get(`/api/v1/projects${path}`)),
      postProjects: (path: string, body?: Record<string, unknown>) =>
        auth(request(server).post(`/api/v1/projects${path}`)).send(body),
      putProject: (path: string, body?: Record<string, unknown>) =>
        auth(request(server).put(`/api/v1/projects${path}`)).send(body),
      delProject: (path: string) =>
        auth(request(server).delete(`/api/v1/projects${path}`)),
      postMilestone: (body?: Record<string, unknown>) =>
        auth(request(server).post(`/api/v1/milestones`)).send(body),
      postTask: (body?: Record<string, unknown>) =>
        auth(request(server).post(`/api/v1/tasks`)).send(body),
    };
  }

  /**
   * 打通 toProjectItem 的聚合查询（成员数 / 里程碑分组 / 任务分组）。
   * row 同时作为 project.findFirst 的返回值——创建收尾与详情都会回读这一行。
   */
  function mockAggregates(row: Record<string, unknown>): void {
    prisma.project.findFirst.mockResolvedValue(row);
    prisma.projectMember.count.mockResolvedValue(1);
    prisma.milestone.groupBy.mockResolvedValue([]);
    prisma.task.groupBy.mockResolvedValue([]);
  }

  beforeAll(async () => {
    tx.notification.create.mockResolvedValue({
      id: 50n,
      userId: 2n,
      type: 'approval_submitted',
      refType: 'approval',
      refId: 31n,
      isRead: 0,
      createdAt: new Date('2026-12-05T10:00:00Z'),
      updatedAt: new Date('2026-12-05T10:00:00Z'),
      deleted: 0,
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(ActivityService)
      .useValue(activity)
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix(API_PREFIX);
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    const auth = app.get(AuthService);
    creatorToken = await auth.sign({ userId: '9', username: 'e2e-creator' });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    // clearAllMocks 不复位返回值：把互相覆盖过的几处复位，保证每条用例起点一致
    prisma.project.findFirst.mockResolvedValue(null);
    prisma.project.findMany.mockResolvedValue([]);
    prisma.project.count.mockResolvedValue(0);
    prisma.project.update.mockResolvedValue({});
    prisma.projectMember.findMany.mockResolvedValue([]);
    prisma.teamMember.findFirst.mockResolvedValue(null);
    tx.teamMember.findFirst.mockResolvedValue(null);
    tx.approval.create.mockResolvedValue({ id: 31n });
    tx.projectMember.create.mockResolvedValue({});
    tx.milestone.create.mockResolvedValue({
      id: 71n,
      projectId: 5n,
      name: '完成开题',
      dueDate: null,
      status: 'pending',
      createdAt: new Date('2026-12-05T10:00:00Z'),
    });
  });

  it('未登录访问项目 / 任务 / 里程碑 / 删除接口返回 401', async () => {
    const anonymous = [
      () => api(null).getProjects(''),
      () => api(null).postProjects('', { name: 'x' }),
      () => api(null).postTask({ projectId: '5', title: 'x' }),
      () => api(null).postMilestone({ projectId: '5', name: 'x' }),
      () => api(null).delProject('/5'),
    ];
    for (const send of anonymous) {
      const res = await send();
      expect(res.status).toBe(401);
      expect(envelope<null>(res).code).toBe(401);
    }
  });

  it('创建项目 DTO：submitApproval 非布尔、approverId 形态、多余字段一律 400', async () => {
    const cases: Array<{ body: Record<string, unknown>; keyword: string }> = [
      {
        body: { name: 'x', submitApproval: 'yes' },
        keyword: 'submitApproval 需为布尔值',
      },
      {
        body: { name: 'x', submitApproval: true, approverId: 'abc' },
        keyword: 'approverId 需为合法 id',
      },
      {
        body: { name: 'x', submitApproval: true, approverId: -1 },
        keyword: 'approverId 需为合法 id',
      },
      {
        body: { name: 'x', approvalStatus: 'approved' },
        keyword: 'approvalStatus',
      },
    ];
    for (const { body, keyword } of cases) {
      const res = await api(creatorToken).postProjects('', body);
      expect(res.status).toBe(400);
      expect(envelope<null>(res).code).toBe(400);
      expect(envelope<null>(res).message).toContain(keyword);
    }
    // DTO 拦下的请求不会走到事务
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('勾审批创建项目：201 且项目 pending 落库、审批单同事务创建、通知发给审批人', async () => {
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 9n,
      role: 'owner',
    });
    tx.project.create.mockResolvedValue(
      projectRow({ approvalStatus: 'pending' }),
    );
    // 事务内查审批人资格：用户 2 是组 7 的管理员
    tx.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 2n,
      role: 'admin',
    });
    tx.user.findFirstOrThrow.mockResolvedValue({
      nickname: '鲍勃',
      username: 'e2e-creator',
    });
    mockAggregates(projectRow({ approvalStatus: 'pending' }));

    const res = await api(creatorToken)
      .postProjects('', {
        name: '校园二手书平台',
        teamId: '7',
        submitApproval: true,
        approverId: '2',
      })
      .expect(201);

    expect(envelope<{ approvalStatus: string }>(res).data).toMatchObject({
      approvalStatus: 'pending',
    });
    const projectCalls = tx.project.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(projectCalls[0][0].data.approvalStatus).toBe('pending');
    const approvalCalls = tx.approval.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(approvalCalls[0][0].data).toMatchObject({
      teamId: 7n,
      type: 'project_founding',
      refType: 'project',
      refId: 5n,
      applicantId: 9n,
      approverId: 2n,
    });
    // 提交审批的通知在事务内写给审批人（用户 2）
    expect(tx.notification.create.mock.calls[0][0]).toMatchObject({
      data: { userId: 2n, type: 'approval_submitted', refType: 'approval' },
    });
  });

  it('勾审批但没给审批人 → 400「提交审批时必须指定审批人」，项目不落库', async () => {
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 9n,
      role: 'owner',
    });

    const res = await api(creatorToken)
      .postProjects('', {
        name: '校园二手书平台',
        teamId: '7',
        submitApproval: true,
      })
      .expect(400);
    expect(envelope<null>(res).message).toBe('提交审批时必须指定审批人');
    expect(tx.project.create).not.toHaveBeenCalled();
    expect(tx.approval.create).not.toHaveBeenCalled();
  });

  it('审批人不是组长 / 管理员 → 400，事务整体回滚（项目也不落库）', async () => {
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 9n,
      role: 'owner',
    });
    tx.project.create.mockResolvedValue(projectRow());
    // 事务内查审批人资格：用户 3 只是普通成员
    tx.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 3n,
      role: 'member',
    });

    const res = await api(creatorToken)
      .postProjects('', {
        name: '校园二手书平台',
        teamId: '7',
        submitApproval: true,
        approverId: '3',
      })
      .expect(400);
    expect(envelope<null>(res).message).toBe(
      '审批人需为该课题组的组长或管理员',
    );
    // 响应体不会出现项目条目：对外没有这个项目
    expect(envelope<null>(res).data).toBeNull();
  });

  it('不勾审批：兼容历史行为，项目 approvalStatus 为 none，不产生审批单', async () => {
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 9n,
      role: 'owner',
    });
    tx.project.create.mockResolvedValue(projectRow());
    mockAggregates(projectRow());

    const res = await api(creatorToken)
      .postProjects('', { name: '校园二手书平台', teamId: '7' })
      .expect(201);
    expect(envelope<{ approvalStatus: string }>(res).data).toMatchObject({
      approvalStatus: 'none',
    });
    expect(tx.approval.create).not.toHaveBeenCalled();
    expect(tx.notification.create).not.toHaveBeenCalled();
    const projectCalls = tx.project.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(projectCalls[0][0].data.approvalStatus).toBeUndefined();
  });

  it('项目列表与详情带出 approvalStatus', async () => {
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    // 详情的 requireProject 会回查成员关系
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 9n,
      role: 'owner',
    });
    prisma.project.count.mockResolvedValue(1);
    prisma.project.findMany.mockResolvedValue([
      projectRow({ approvalStatus: 'pending' }),
    ]);
    mockAggregates(projectRow({ approvalStatus: 'pending' }));

    const list = await api(creatorToken).getProjects('').expect(200);
    expect(
      envelope<{ list: Array<{ approvalStatus: string }> }>(list).data?.list[0],
    ).toMatchObject({ approvalStatus: 'pending' });

    const detail = await api(creatorToken).getProjects('/5').expect(200);
    expect(envelope<{ approvalStatus: string }>(detail).data).toMatchObject({
      approvalStatus: 'pending',
    });
  });

  it('待审批 / 已驳回的项目拦截新建任务与里程碑（403），none 项目不受影响', async () => {
    const owner = { teamId: 7n, userId: 9n, role: 'owner' };
    const createdTask = {
      id: 11n,
      projectId: 5n,
      title: '冒烟任务',
      description: '',
      status: 'todo',
      priority: 'medium',
      dueDate: null,
      sortOrder: 100,
      createdAt: new Date('2026-12-05T10:00:00Z'),
      project: { name: '校园二手书平台', teamId: 7n },
      assignees: [],
    };

    // 待审批项目：建任务 / 建里程碑都 403
    prisma.project.findFirst.mockResolvedValue(
      projectRow({ approvalStatus: 'pending' }),
    );
    prisma.teamMember.findFirst.mockResolvedValue(owner);
    const taskBlocked = await api(creatorToken)
      .postTask({ projectId: '5', title: '冒烟任务' })
      .expect(403);
    expect(envelope<null>(taskBlocked).message).toBe(
      '项目正在审批中，审批通过后才能新建任务',
    );
    const milestoneBlocked = await api(creatorToken)
      .postMilestone({ projectId: '5', name: '完成开题' })
      .expect(403);
    expect(envelope<null>(milestoneBlocked).message).toBe(
      '项目正在审批中，审批通过后才能新建里程碑',
    );
    expect(tx.task.create).not.toHaveBeenCalled();
    expect(tx.milestone.create).not.toHaveBeenCalled();

    // 已驳回项目：403，文案指向驳回理由与重提
    prisma.project.findFirst.mockResolvedValue(
      projectRow({ approvalStatus: 'rejected' }),
    );
    const rejectedBlock = await api(creatorToken)
      .postTask({ projectId: '5', title: '冒烟任务' })
      .expect(403);
    expect(envelope<null>(rejectedBlock).message).toBe(
      '项目审批未通过，暂不能新建任务；可查看驳回理由并修改后重提审批',
    );

    // none 项目（存量行为）：任务照常创建
    prisma.project.findFirst.mockResolvedValue(projectRow());
    tx.task.create.mockResolvedValue(createdTask);
    tx.task.findFirst.mockResolvedValue(null); // 列内无任务 → sortOrder=100
    prisma.task.findFirst.mockResolvedValue(createdTask);
    await api(creatorToken)
      .postTask({ projectId: '5', title: '冒烟任务' })
      .expect(201);
    expect(tx.task.create).toHaveBeenCalledTimes(1);
  });

  it('待审批中的项目不能删除（409），none 项目照常删除', async () => {
    const owner = { teamId: 7n, userId: 9n, role: 'owner' };
    prisma.teamMember.findFirst.mockResolvedValue(owner);

    prisma.project.findFirst.mockResolvedValue(
      projectRow({ approvalStatus: 'pending' }),
    );
    const blocked = await api(creatorToken).delProject('/5').expect(409);
    expect(envelope<null>(blocked).message).toBe('项目正在审批中，暂不能删除');
    expect(prisma.project.update).not.toHaveBeenCalled();

    prisma.project.findFirst.mockResolvedValue(projectRow());
    await api(creatorToken).delProject('/5').expect(200);
    expect(prisma.project.update).toHaveBeenCalledTimes(1);
  });

  it('待审批项目不能通过 PUT 变更 status（403），改名称放行（Issue #121）', async () => {
    const owner = { teamId: 7n, userId: 9n, role: 'owner' };
    prisma.teamMember.findFirst.mockResolvedValue(owner);

    // pending：换状态 403，且不写库
    prisma.project.findFirst.mockResolvedValue(
      projectRow({ approvalStatus: 'pending' }),
    );
    const blocked = await api(creatorToken)
      .putProject('/5', { status: 'active' })
      .expect(403);
    expect(envelope<null>(blocked).message).toBe('项目审批中，暂不能变更状态');
    expect(prisma.project.update).not.toHaveBeenCalled();

    // pending：只改名称 200，写入 update
    mockAggregates(projectRow({ approvalStatus: 'pending' }));
    await api(creatorToken).putProject('/5', { name: '新名称' }).expect(200);
    const updateCalls = prisma.project.update.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].data).toEqual({ name: '新名称' });
  });

  it('none 项目可通过 PUT 变更 status（Issue #121）', async () => {
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 9n,
      role: 'owner',
    });
    mockAggregates(projectRow());

    await api(creatorToken).putProject('/5', { status: 'active' }).expect(200);

    const updateCalls = prisma.project.update.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0][0].data.status).toBe('active');
  });

  it('Swagger：创建项目契约进文档，submitApproval / approverId 已声明', () => {
    const document = SwaggerModule.createDocument(
      app as never,
      new DocumentBuilder().setTitle('test').setVersion('0.1').build(),
    );
    const schemaOf = (name: string): DocSchema =>
      (document.components?.schemas?.[name] ?? {}) as DocSchema;
    const dto = schemaOf('CreateProjectDto');
    expect(dto.properties?.submitApproval?.type).toBe('boolean');
    expect(dto.properties?.approverId?.type).toBe('string');
  });
});
