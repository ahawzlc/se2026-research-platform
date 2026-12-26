import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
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

/** 审批单条目（断言时只取关心的字段） */
interface ApprovalRow {
  id: string;
  type: string;
  status: string;
  comment: string;
  note: string;
  canDecide: boolean;
  ref: { type: string; id: string; title: string; deleted: boolean };
  decidedAt: string;
}

/** Swagger 文档里断言用到的最小形状 */
interface DocOperation {
  tags?: string[];
  requestBody?: { content: Record<string, { schema: unknown }> };
}
interface DocSchema {
  required?: string[];
  properties?: Record<string, { enum?: unknown[] }>;
}

/** project 表一行 */
const projectRow = {
  id: 5n,
  name: '校园二手书平台',
  teamId: 7n,
  approvalStatus: 'none',
  deleted: 0,
};

/** approval 表一行（带关系）：申请人 9 把项目 5 提交给审批人 1，课题组 7 */
function approvalRow(overrides: Record<string, unknown> = {}) {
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

/**
 * 审批中心 HTTP 层验收（线②，卡 A-1）：真实 JWT / DTO / Service，替身数据库。
 *
 * 覆盖单测够不到的三层：
 *   - 鉴权链路：四个审批接口未登录一律 401；
 *   - DTO 校验：id 形态、枚举、多余字段、长度上限经真实 ValidationPipe 生效；
 *   - Swagger：三个冻结接口 + 详情接口进文档（任务卡要求「同步 docs/01 + Swagger」）。
 * SQL 行为（条件更新防双批、逻辑删除过滤、通知落库）由
 * test/integration/approvals.int-spec.ts 在真库验证。
 */
describe('审批中心 (e2e)', () => {
  let app: INestApplication<App>;
  /** 审批人（用户 1）与申请人（用户 9）的令牌 */
  let approverToken: string;
  let applicantToken: string;

  /** 事务内的替身：写操作都发生在这里 */
  const tx = {
    approval: { create: jest.fn(), updateMany: jest.fn() },
    project: { updateMany: jest.fn() },
    achievement: { updateMany: jest.fn() },
    // 事务内只查「审批人资格」；事务外的成员查询是另一个替身，两边返回值不串
    teamMember: { findFirst: jest.fn() },
    user: { findFirstOrThrow: jest.fn() },
    // 审批与提交会在同一事务里经真实的 NotificationsService 写通知；
    // 带上签名，读 mock.calls 断言时才有类型
    notification: {
      create: jest.fn<Promise<unknown>, [{ data: Record<string, unknown> }]>(),
    },
  };
  const prisma = {
    // MeetingSummaryService.onModuleInit 会 updateMany 重置 pending 纪要，
    // 不 mock 会在 e2e 启动日志里刷 ERROR。
    meeting: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    project: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      updateMany: tx.project.updateMany,
    },
    achievement: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      updateMany: tx.achievement.updateMany,
    },
    approval: {
      create: tx.approval.create,
      updateMany: tx.approval.updateMany,
      findFirst: jest.fn(),
      findFirstOrThrow: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    // 事务外：提交人是否为本组成员（findFirst）、我加入的课题组与角色（findMany）
    teamMember: { findFirst: jest.fn(), findMany: jest.fn() },
    // 交互式事务：直接把 tx 交给回调执行
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };

  /**
   * 带登录态的请求。请求头必须设在具体的 get/post 实例上——
   * 设在 request() 工厂对象上不会带到随后新建的请求（会全部变成未登录的 401）。
   */
  function api(token: string | null) {
    const server = app.getHttpServer();
    const auth = (req: request.Test) =>
      token === null ? req : req.set('Authorization', `Bearer ${token}`);
    return {
      get: (path: string) =>
        auth(request(server).get(`/api/v1/approvals${path}`)),
      post: (path: string, body?: Record<string, unknown>) =>
        auth(request(server).post(`/api/v1/approvals${path}`)).send(body),
      put: (path: string, body?: Record<string, unknown>) =>
        auth(request(server).put(`/api/v1/approvals${path}`)).send(body),
    };
  }

  beforeAll(async () => {
    tx.notification.create.mockResolvedValue({
      id: 50n,
      userId: 1n,
      type: 'approval_submitted',
      refType: 'approval',
      refId: 31n,
      isRead: 0,
      createdAt: new Date('2026-12-03T10:00:00Z'),
      updatedAt: new Date('2026-12-03T10:00:00Z'),
      deleted: 0,
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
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
    approverToken = await auth.sign({ userId: '1', username: 'e2e-approver' });
    applicantToken = await auth.sign({
      userId: '9',
      username: 'e2e-applicant',
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    // clearAllMocks 不复位返回值：把互相覆盖过的几处复位，保证每条用例起点一致
    prisma.approval.findFirst.mockResolvedValue(null);
    prisma.approval.findMany.mockResolvedValue([]);
    prisma.approval.count.mockResolvedValue(0);
    prisma.teamMember.findFirst.mockResolvedValue(null);
    prisma.teamMember.findMany.mockResolvedValue([]);
    prisma.project.findFirst.mockResolvedValue(null);
    prisma.project.findMany.mockResolvedValue([]);
    tx.teamMember.findFirst.mockResolvedValue(null);
    tx.project.updateMany.mockResolvedValue({ count: 0 });
    tx.approval.updateMany.mockResolvedValue({ count: 0 });
  });

  it('未登录访问审批接口返回 401 与业务错误码', async () => {
    // 逐个构造并等待：supertest 在服务尚未监听时预建多个请求会出错
    const anonymous = [
      () => api(null).get(''),
      () => api(null).get('/31'),
      () => api(null).post('', {}),
      () => api(null).put('/31/decide', {}),
    ];
    for (const send of anonymous) {
      const res = await send();
      expect(res.status).toBe(401);
      expect(envelope<null>(res).code).toBe(401);
    }
    expect(prisma.approval.findMany).not.toHaveBeenCalled();
  });

  it('提交成功：HTTP 201，统一返回体 code=0，通知经真实的 NotificationsService 在同一事务写入', async () => {
    prisma.project.findFirst.mockResolvedValue(projectRow);
    prisma.teamMember.findFirst.mockResolvedValue({ id: 100n });
    tx.project.updateMany.mockResolvedValue({ count: 1 });
    tx.teamMember.findFirst.mockResolvedValue({ role: 'owner' });
    tx.user.findFirstOrThrow.mockResolvedValue({
      nickname: '鲍勃',
      username: 'bob',
    });
    tx.approval.create.mockResolvedValue({ id: 31n });
    prisma.project.findMany.mockResolvedValue([projectRow]);
    prisma.approval.findFirstOrThrow.mockResolvedValue(approvalRow());

    const res = await api(applicantToken)
      .post('', {
        type: 'project_founding',
        refId: '5',
        approverId: '1',
        note: '请审阅',
      })
      .expect(201);

    const body = envelope<ApprovalRow>(res);
    expect(body.code).toBe(0);
    expect(body.message).toBe('ok');
    expect(body.data).toMatchObject({
      id: '31',
      type: 'project_founding',
      status: 'pending',
      note: '请审阅',
      canDecide: false,
      ref: { type: 'project', id: '5', title: '校园二手书平台' },
    });
    // 审批人资格在事务内校验
    expect(tx.teamMember.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { teamId: 7n, userId: 1n, deleted: 0 },
      }),
    );
    // 断言读 mock.calls 显式比较（嵌套的 expect.objectContaining 会触发 no-unsafe-assignment）
    expect(tx.notification.create.mock.calls[0][0]).toMatchObject({
      data: {
        userId: 1n,
        type: 'approval_submitted',
        title: '鲍勃 提交了项目《校园二手书平台》的立项审批，请你处理',
        refType: 'approval',
        refId: 31n,
      },
    });
  });

  it('提交 DTO：类型、id 形态、多余字段、长度上限，非法入参一律 400', async () => {
    const valid = { type: 'project_founding', refId: '5', approverId: '1' };
    const cases: Array<{ body: Record<string, unknown>; keyword: string }> = [
      {
        body: { refId: '5', approverId: '1' },
        keyword: '审批类型取值非法',
      },
      { body: { ...valid, type: 'project' }, keyword: '审批类型取值非法' },
      { body: { type: valid.type, approverId: '1' }, keyword: 'refId' },
      { body: { ...valid, refId: '5a' }, keyword: 'refId 需为合法 id' },
      // 20 位数字超出 BIGINT：在 DTO 层就拦下，不会到 Prisma 才炸成 500
      {
        body: { ...valid, refId: '12345678901234567890' },
        keyword: 'refId 需为合法 id',
      },
      { body: { ...valid, refId: 5 }, keyword: 'refId 需为字符串' },
      {
        body: { ...valid, approverId: '-1' },
        keyword: 'approverId 需为合法 id',
      },
      { body: { ...valid, status: 'approved' }, keyword: 'status' },
      { body: { ...valid, note: 'a'.repeat(501) }, keyword: '最长 500' },
    ];
    for (const { body, keyword } of cases) {
      const res = await api(applicantToken).post('', body);
      expect(res.status).toBe(400);
      expect(envelope<null>(res).code).toBe(400);
      expect(envelope<null>(res).message).toContain(keyword);
    }
    // DTO 拦下的请求不会走到 service
    expect(prisma.project.findFirst).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('提交：对象不存在 404；他组成员与不存在同口径 404；审批中 409；审批人不是组长 400', async () => {
    const payload = { type: 'project_founding', refId: '5', approverId: '1' };

    const missing = await api(applicantToken).post('', payload).expect(404);
    expect(envelope<null>(missing).message).toBe('项目不存在');

    // 对象存在，但申请人（9）不是课题组 7 的成员：仍是 404，不泄露对象存在
    prisma.project.findFirst.mockResolvedValue(projectRow);
    const outsider = await api(applicantToken).post('', payload).expect(404);
    expect(envelope<null>(outsider).message).toBe('项目不存在');

    prisma.teamMember.findFirst.mockResolvedValue({ id: 100n });
    prisma.project.findFirst.mockResolvedValue({
      ...projectRow,
      approvalStatus: 'pending',
    });
    const inProgress = await api(applicantToken).post('', payload).expect(409);
    expect(envelope<null>(inProgress).message).toBe('该项目已在审批中');

    // 审批人（1）在组里只是普通成员
    prisma.project.findFirst.mockResolvedValue(projectRow);
    tx.project.updateMany.mockResolvedValue({ count: 1 });
    tx.teamMember.findFirst.mockResolvedValue({ role: 'member' });
    const notAdmin = await api(applicantToken).post('', payload).expect(400);
    expect(envelope<null>(notAdmin).message).toBe(
      '审批人需为该课题组的组长或管理员',
    );
    expect(tx.approval.create).not.toHaveBeenCalled();
    expect(tx.notification.create).not.toHaveBeenCalled();
  });

  it('审批通过：HTTP 200，返回更新后的审批单', async () => {
    prisma.approval.findFirst.mockResolvedValue(approvalRow());
    prisma.teamMember.findFirst.mockResolvedValue({ role: 'owner' });
    prisma.project.findFirst.mockResolvedValue(projectRow);
    tx.approval.updateMany.mockResolvedValue({ count: 1 });
    tx.project.updateMany.mockResolvedValue({ count: 1 });
    tx.user.findFirstOrThrow.mockResolvedValue({
      nickname: '爱丽丝',
      username: 'alice',
    });

    const res = await api(approverToken)
      .put('/31/decide', { decision: 'approved', comment: '材料齐全' })
      .expect(200);

    const body = envelope<ApprovalRow>(res);
    expect(body.code).toBe(0);
    expect(body.data).toMatchObject({
      id: '31',
      status: 'approved',
      comment: '材料齐全',
      canDecide: false,
    });
    expect(body.data?.decidedAt).not.toBe('');
    // 防双批的条件：只有仍是 pending 的单才会被改
    expect(tx.approval.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 31n, status: 'pending', deleted: 0 },
      }),
    );
    expect(tx.notification.create.mock.calls[0][0]).toMatchObject({
      data: {
        userId: 9n,
        type: 'approval_approved',
        title: '爱丽丝 通过了你提交的项目《校园二手书平台》的立项审批',
      },
    });
  });

  it('审批结论 DTO：枚举、多余字段、长度；驳回理由全是空格经 trim 后 400', async () => {
    prisma.approval.findFirst.mockResolvedValue(approvalRow());
    prisma.teamMember.findFirst.mockResolvedValue({ role: 'owner' });
    prisma.project.findFirst.mockResolvedValue(projectRow);

    const cases: Array<{ body: Record<string, unknown>; keyword: string }> = [
      { body: { decision: 'pending' }, keyword: '审批结论取值非法' },
      { body: {}, keyword: '审批结论取值非法' },
      {
        body: { decision: 'approved', status: 'approved' },
        keyword: 'status',
      },
      {
        body: { decision: 'approved', comment: 'a'.repeat(501) },
        keyword: '最长 500',
      },
      {
        body: { decision: 'rejected', comment: '   ' },
        keyword: '驳回时必须填写理由',
      },
      { body: { decision: 'rejected' }, keyword: '驳回时必须填写理由' },
    ];
    for (const { body, keyword } of cases) {
      const res = await api(approverToken).put('/31/decide', body);
      expect(res.status).toBe(400);
      expect(envelope<null>(res).code).toBe(400);
      expect(envelope<null>(res).message).toContain(keyword);
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('审批的失败分支：他组 404、非指定审批人 403、被降级 403、已处理 409、并发落败 409', async () => {
    const decide = { decision: 'approved' };
    const path = '/31/decide';

    // 不存在 / id 非法 → 404
    await api(approverToken).put(path, decide).expect(404);
    await api(approverToken).put('/abc/decide', decide).expect(404);

    // 他组成员：审批单存在，但操作者（1）不是该单所属课题组的成员 → 404
    prisma.approval.findFirst.mockResolvedValue(approvalRow());
    const outsider = await api(approverToken).put(path, decide).expect(404);
    expect(envelope<null>(outsider).message).toBe('审批不存在');

    // 申请人本人试图审批自己提交的单（即便自己是组长）→ 403
    prisma.teamMember.findFirst.mockResolvedValue({ role: 'owner' });
    prisma.approval.findFirst.mockResolvedValue(
      approvalRow({ applicantId: 1n, approverId: 2n }),
    );
    const selfDecide = await api(approverToken).put(path, decide).expect(403);
    expect(envelope<null>(selfDecide).message).toBe('不能审批自己提交的申请');

    // 本组管理员但不是指定审批人（这张单的审批人是 2）→ 403
    prisma.teamMember.findFirst.mockResolvedValue({ role: 'admin' });
    prisma.approval.findFirst.mockResolvedValue(
      approvalRow({ approverId: 2n }),
    );
    const notApprover = await api(approverToken).put(path, decide).expect(403);
    expect(envelope<null>(notApprover).message).toBe(
      '仅指定的审批人或课题组组长可处理该审批',
    );

    // 指定审批人但已被降为普通成员 → 403
    prisma.approval.findFirst.mockResolvedValue(approvalRow());
    prisma.teamMember.findFirst.mockResolvedValue({ role: 'member' });
    const demoted = await api(approverToken).put(path, decide).expect(403);
    expect(envelope<null>(demoted).message).toBe(
      '审批人需为课题组的组长或管理员',
    );

    // 已处理 → 409
    prisma.teamMember.findFirst.mockResolvedValue({ role: 'owner' });
    prisma.approval.findFirst.mockResolvedValue(
      approvalRow({ status: 'rejected' }),
    );
    const handled = await api(approverToken).put(path, decide).expect(409);
    expect(envelope<null>(handled).message).toBe('该审批已处理');

    // 并发双批的落败方：事务内占位影响行数为 0 → 409
    prisma.approval.findFirst.mockResolvedValue(approvalRow());
    prisma.project.findFirst.mockResolvedValue(projectRow);
    const lost = await api(approverToken).put(path, decide).expect(409);
    expect(envelope<null>(lost).message).toBe('该审批已处理');
    expect(tx.project.updateMany).not.toHaveBeenCalled();
    expect(tx.notification.create).not.toHaveBeenCalled();
  });

  it('审批单详情：本组成员可见；他组 404', async () => {
    prisma.approval.findFirst.mockResolvedValue(approvalRow());
    prisma.teamMember.findFirst.mockResolvedValue({ role: 'owner' });
    prisma.project.findFirst.mockResolvedValue(projectRow);

    const res = await api(approverToken).get('/31').expect(200);
    expect(envelope<ApprovalRow>(res).data).toMatchObject({
      id: '31',
      status: 'pending',
      canDecide: true,
    });

    prisma.teamMember.findFirst.mockResolvedValue(null);
    await api(approverToken).get('/31').expect(404);
  });

  it('列表：标准分页结构，inbox / outbox 换查询条件，status 逗号多值生效', async () => {
    prisma.teamMember.findMany.mockResolvedValue([{ teamId: 7n }]);
    prisma.approval.count.mockResolvedValue(1);
    prisma.approval.findMany.mockResolvedValue([approvalRow()]);
    prisma.project.findMany.mockResolvedValue([projectRow]);

    const inbox = await api(approverToken).get('').expect(200);
    expect(
      envelope<{ total: number; page: number; size: number }>(inbox).data,
    ).toMatchObject({ total: 1, page: 1, size: 20 });
    expect(prisma.approval.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { deleted: 0, teamId: { in: [7n] }, approverId: 1n },
      }),
    );

    await api(applicantToken)
      .get('?box=outbox&status=pending,approved')
      .expect(200);
    expect(prisma.approval.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          deleted: 0,
          teamId: { in: [7n] },
          applicantId: 9n,
          status: { in: ['pending', 'approved'] },
        },
      }),
    );
  });

  it('列表查询参数：box / status / page / size 非法一律 400', async () => {
    const cases: Array<{ query: string; keyword: string }> = [
      { query: '?box=all', keyword: 'box 取值非法' },
      { query: '?status=done', keyword: 'status 取值非法' },
      { query: '?status=pending,done', keyword: 'status 取值非法' },
      { query: '?page=0', keyword: 'page 最小为 1' },
      { query: '?size=101', keyword: 'size 最大为 100' },
      { query: '?page=abc', keyword: 'page 需为整数' },
    ];
    for (const { query, keyword } of cases) {
      const res = await api(approverToken).get(query);
      expect(res.status).toBe(400);
      expect(envelope<null>(res).message).toContain(keyword);
    }
    expect(prisma.approval.findMany).not.toHaveBeenCalled();
  });

  it('Swagger：三个冻结接口与详情接口进文档，归在「审批中心」标签下', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('test').setVersion('0.1').build(),
    );
    // 文档对象的类型是「引用 | 实体」的联合，直接取属性过不了类型检查；这里只取断言要用的字段
    const operation = (path: string, method: string): DocOperation =>
      (document.paths[path] as Record<string, DocOperation | undefined>)?.[
        method
      ] ?? {};
    const schemaOf = (name: string): DocSchema =>
      (document.components?.schemas?.[name] ?? {}) as DocSchema;

    expect(
      Object.keys(document.paths['/api/v1/approvals'] ?? {}).sort(),
    ).toEqual(['get', 'post']);
    expect(Object.keys(document.paths['/api/v1/approvals/{id}'] ?? {})).toEqual(
      ['get'],
    );
    expect(
      Object.keys(document.paths['/api/v1/approvals/{id}/decide'] ?? {}),
    ).toEqual(['put']);
    expect(operation('/api/v1/approvals', 'post').tags).toEqual(['审批中心']);

    // 入参形态进文档：请求体指向 DTO，提交必填 type / refId / approverId，结论是 approved / rejected
    expect(
      operation('/api/v1/approvals', 'post').requestBody?.content[
        'application/json'
      ]?.schema,
    ).toEqual({ $ref: '#/components/schemas/CreateApprovalDto' });
    expect(
      operation('/api/v1/approvals/{id}/decide', 'put').requestBody?.content[
        'application/json'
      ]?.schema,
    ).toEqual({ $ref: '#/components/schemas/DecideApprovalDto' });
    expect(schemaOf('CreateApprovalDto').required).toEqual([
      'type',
      'refId',
      'approverId',
    ]);
    expect(schemaOf('DecideApprovalDto').properties?.decision?.enum).toEqual([
      'approved',
      'rejected',
    ]);
  });
});
