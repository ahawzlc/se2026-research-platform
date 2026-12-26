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
  properties?: Record<string, { type?: string; enum?: unknown[] }>;
}

/** achievement 表一行（事务返回与详情回读共用） */
function achievementRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 12n,
    projectId: 3n,
    type: 'paper',
    title: '深度学习综述',
    description: null,
    approvalStatus: 'none',
    fileId: null,
    createdAt: new Date('2026-12-05T10:00:00Z'),
    updatedAt: new Date('2026-12-05T10:00:00Z'),
    deleted: 0,
    project: { name: '智能感知实验平台' },
    file: null,
    members: [],
    ...overrides,
  };
}

/**
 * 成果上报审批 HTTP 层验收（线②，卡 A-3）：真实 JWT / DTO / Service，替身数据库。
 *
 * 覆盖单测够不到的三层：
 *   - 鉴权：登记 / 删除成果未登录一律 401；
 *   - DTO：submitApproval 布尔、approverId 形态、approvalStatus 筛选取值经真实 ValidationPipe 生效；
 *   - 组装：成果条目带出 approvalStatus、审批单与成果同事务创建、埋点仍随创建写入。
 * 参与度计分联动（统计口径过滤）由 participation 单测与真库集成验证。
 */
describe('成果上报审批 (e2e)', () => {
  let app: INestApplication<App>;
  /** 登记人（用户 1）令牌 */
  let creatorToken: string;

  /** 事务内的替身：写操作都发生在这里 */
  const tx = {
    achievement: { create: jest.fn<Promise<unknown>, [unknown]>() },
    achievementMember: { createMany: jest.fn<Promise<unknown>, [unknown]>() },
    activityLog: { create: jest.fn<Promise<unknown>, [unknown]>() },
    approval: { create: jest.fn<Promise<unknown>, [unknown]>() },
    // 事务内查「审批人资格」；事务外的成员查询是另一个替身
    teamMember: { findFirst: jest.fn<Promise<unknown>, [unknown]>() },
    user: { findFirstOrThrow: jest.fn<Promise<unknown>, [unknown]>() },
    notification: {
      create: jest.fn<Promise<unknown>, [{ data: Record<string, unknown> }]>(),
    },
  };
  const prisma = {
    // MeetingSummaryService.onModuleInit 会 updateMany 重置 pending 纪要，
    // 不 mock 会在 e2e 启动日志里刷 ERROR。
    meeting: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    achievement: {
      create: tx.achievement.create,
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest.fn<Promise<unknown[]>, [unknown]>(),
      count: jest.fn<Promise<number>, [unknown]>(),
      update: jest.fn<Promise<unknown>, [unknown]>(),
    },
    achievementMember: { createMany: tx.achievementMember.createMany },
    project: { findFirst: jest.fn<Promise<unknown>, [unknown]>() },
    file: { findFirst: jest.fn<Promise<unknown>, [unknown]>() },
    approval: { create: tx.approval.create },
    // 事务外：登记人是否本组成员（findFirst）、我加入的课题组（findMany）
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
      getAchievements: (path: string) =>
        auth(request(server).get(`/api/v1/achievements${path}`)),
      postAchievements: (body?: Record<string, unknown>) =>
        auth(request(server).post(`/api/v1/achievements`)).send(body),
      delAchievement: (path: string) =>
        auth(request(server).delete(`/api/v1/achievements${path}`)),
    };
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
    creatorToken = await auth.sign({ userId: '1', username: 'e2e-author' });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    // clearAllMocks 不复位返回值：把互相覆盖过的几处复位，保证每条用例起点一致
    prisma.achievement.findFirst.mockResolvedValue(null);
    prisma.achievement.findMany.mockResolvedValue([]);
    prisma.achievement.count.mockResolvedValue(0);
    prisma.achievement.update.mockResolvedValue({});
    prisma.project.findFirst.mockResolvedValue(null);
    prisma.teamMember.findFirst.mockResolvedValue(null);
    prisma.teamMember.findMany.mockResolvedValue([]);
    tx.teamMember.findFirst.mockResolvedValue(null);
    tx.approval.create.mockResolvedValue({ id: 31n });
    tx.achievementMember.createMany.mockResolvedValue({ count: 0 });
    tx.activityLog.create.mockResolvedValue({});
  });

  it('未登录访问登记 / 删除成果接口返回 401', async () => {
    const anonymous = [
      () =>
        api(null).postAchievements({
          projectId: '3',
          type: 'paper',
          title: 'x',
        }),
      () => api(null).delAchievement('/12'),
    ];
    for (const send of anonymous) {
      const res = await send();
      expect(res.status).toBe(401);
      expect(envelope<null>(res).code).toBe(401);
    }
  });

  it('登记成果 DTO：submitApproval 非布尔、approverId 形态、筛选取值非法一律 400', async () => {
    const cases: Array<{
      body: unknown;
      send: (b: unknown) => Promise<request.Response>;
      keyword: string;
    }> = [
      {
        body: {
          projectId: '3',
          type: 'paper',
          title: 'x',
          submitApproval: 'yes',
        },
        send: (b) =>
          api(creatorToken).postAchievements(b as Record<string, unknown>),
        keyword: 'submitApproval 需为布尔值',
      },
      {
        body: {
          projectId: '3',
          type: 'paper',
          title: 'x',
          submitApproval: true,
          approverId: 'abc',
        },
        send: (b) =>
          api(creatorToken).postAchievements(b as Record<string, unknown>),
        keyword: 'approverId 需为合法 id',
      },
      {
        body: { approvalStatus: 'reviewing' },
        send: (b) =>
          api(creatorToken).getAchievements(
            `?${new URLSearchParams(b as Record<string, string>)}`,
          ),
        keyword: 'approvalStatus 取值非法',
      },
      {
        // Issue #139：keyword 与项目列表同口径，最长 100 个字符
        body: { keyword: 'x'.repeat(101) },
        send: (b) =>
          api(creatorToken).getAchievements(
            `?${new URLSearchParams(b as Record<string, string>)}`,
          ),
        keyword: 'keyword 最长 100 个字符',
      },
    ];
    for (const { body, send, keyword } of cases) {
      const res = await send(body);
      expect(res.status).toBe(400);
      expect(envelope<null>(res).code).toBe(400);
      expect(envelope<null>(res).message).toContain(keyword);
    }
  });

  it('勾审批登记成果：201 且成果 pending 落库、审批单同事务创建、埋点仍随创建写入', async () => {
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });
    tx.achievement.create.mockResolvedValue(
      achievementRow({ approvalStatus: 'pending' }),
    );
    // 详情回读（create 收尾走 detail）
    prisma.achievement.findFirst.mockResolvedValue(
      achievementRow({ approvalStatus: 'pending' }),
    );
    // 事务内查审批人资格：用户 2 是组 7 的管理员
    tx.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 2n,
      role: 'admin',
    });
    tx.user.findFirstOrThrow.mockResolvedValue({
      nickname: '甲',
      username: 'e2e-author',
    });

    const res = await api(creatorToken)
      .postAchievements({
        projectId: '3',
        type: 'paper',
        title: '深度学习综述',
        submitApproval: true,
        approverId: '2',
      })
      .expect(201);

    expect(envelope<{ approvalStatus: string }>(res).data).toMatchObject({
      approvalStatus: 'pending',
    });
    const createCalls = tx.achievement.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(createCalls[0][0].data.approvalStatus).toBe('pending');
    const approvalCalls = tx.approval.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(approvalCalls[0][0].data).toMatchObject({
      teamId: 7n,
      type: 'achievement_report',
      refType: 'achievement',
      refId: 12n,
      applicantId: 1n,
      approverId: 2n,
    });
    // 埋点仍随创建写入：计不计分由统计口径按 approvalStatus 过滤（卡 A-3 方案）
    expect(activity.recordInTransaction).toHaveBeenCalledTimes(1);
    // 提交审批的通知在事务内写给审批人（用户 2）
    expect(tx.notification.create.mock.calls[0][0]).toMatchObject({
      data: { userId: 2n, type: 'approval_submitted', refType: 'approval' },
    });
  });

  it('不勾审批：兼容历史行为，approvalStatus 走默认 none，不产生审批单', async () => {
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });
    tx.achievement.create.mockResolvedValue(achievementRow());
    prisma.achievement.findFirst.mockResolvedValue(achievementRow());

    const res = await api(creatorToken)
      .postAchievements({
        projectId: '3',
        type: 'paper',
        title: '深度学习综述',
      })
      .expect(201);
    expect(envelope<{ approvalStatus: string }>(res).data).toMatchObject({
      approvalStatus: 'none',
    });
    expect(tx.approval.create).not.toHaveBeenCalled();
    const createCalls = tx.achievement.create.mock.calls as unknown as Array<
      [{ data: Record<string, unknown> }]
    >;
    expect(createCalls[0][0].data.approvalStatus).toBeUndefined();
  });

  it('勾审批但没给审批人 → 400「提交审批时必须指定审批人」，成果不落库', async () => {
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });

    const res = await api(creatorToken)
      .postAchievements({
        projectId: '3',
        type: 'paper',
        title: '深度学习综述',
        submitApproval: true,
      })
      .expect(400);
    expect(envelope<null>(res).message).toBe('提交审批时必须指定审批人');
    expect(tx.achievement.create).not.toHaveBeenCalled();
  });

  it('审批人不是组长 / 管理员 → 400，事务整体回滚（成果与埋点都不留）', async () => {
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });
    tx.achievement.create.mockResolvedValue(achievementRow());
    // 事务内查审批人资格：用户 3 只是普通成员
    tx.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 3n,
      role: 'member',
    });

    const res = await api(creatorToken)
      .postAchievements({
        projectId: '3',
        type: 'paper',
        title: '深度学习综述',
        submitApproval: true,
        approverId: '3',
      })
      .expect(400);
    expect(envelope<null>(res).message).toBe(
      '审批人需为该课题组的组长或管理员',
    );
    expect(envelope<null>(res).data).toBeNull();
    // 事务回滚：activityLog 也不会留下（recordInTransaction 在同一事务里）
    expect(activity.recordInTransaction).toHaveBeenCalledTimes(1);
  });

  it('列表按 approvalStatus 筛选条件进入查询；条目带出 approvalStatus', async () => {
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    prisma.achievement.count.mockResolvedValue(1);
    prisma.achievement.findMany.mockResolvedValue([
      achievementRow({ approvalStatus: 'rejected' }),
    ]);

    const res = await api(creatorToken)
      .getAchievements('?projectId=3&approvalStatus=rejected')
      .expect(200);
    const page = envelope<{ list: Array<{ approvalStatus: string }> }>(
      res,
    ).data;
    expect(page?.list[0]).toMatchObject({ approvalStatus: 'rejected' });
    const whereCalls = prisma.achievement.count.mock.calls as unknown as Array<
      [{ where: Record<string, unknown> }]
    >;
    expect(whereCalls[0][0].where.approvalStatus).toBe('rejected');
    expect(whereCalls[0][0].where.projectId).toBe(3n);
  });

  it('待审核中的成果不能删除（409），none 成果照常删除', async () => {
    prisma.project.findFirst.mockResolvedValue({ id: 3n, teamId: 7n });
    prisma.teamMember.findFirst.mockResolvedValue({
      teamId: 7n,
      userId: 1n,
      role: 'member',
    });

    prisma.achievement.findFirst.mockResolvedValue(
      achievementRow({ approvalStatus: 'pending' }),
    );
    const blocked = await api(creatorToken).delAchievement('/12').expect(409);
    expect(envelope<null>(blocked).message).toBe('成果正在审核中，暂不能删除');
    expect(prisma.achievement.update).not.toHaveBeenCalled();

    prisma.achievement.findFirst.mockResolvedValue(achievementRow());
    await api(creatorToken).delAchievement('/12').expect(200);
    expect(prisma.achievement.update).toHaveBeenCalledTimes(1);
  });

  it('Swagger：创建成果契约进文档，submitApproval / approverId 已声明', () => {
    const document = SwaggerModule.createDocument(
      app as never,
      new DocumentBuilder().setTitle('test').setVersion('0.1').build(),
    );
    const schemaOf = (name: string): DocSchema =>
      (document.components?.schemas?.[name] ?? {}) as DocSchema;
    const dto = schemaOf('CreateAchievementDto');
    expect(dto.properties?.submitApproval?.type).toBe('boolean');
    expect(dto.properties?.approverId?.type).toBe('string');
  });
});
