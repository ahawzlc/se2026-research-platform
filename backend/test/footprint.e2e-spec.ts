import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { Prisma } from '@prisma/client';
import {
  DIMENSIONS,
  MODEL_VERSION,
} from '../src/activity/analysis/participation';
import { beijingToday, formatDateTime } from '../src/common/datetime';
import type { Server } from 'node:http';

const tx = {
  teamMember: { findMany: jest.fn() },
  activityLog: { findMany: jest.fn() },
  task: { findMany: jest.fn() },
  message: { findMany: jest.fn() },
  achievement: { findMany: jest.fn() },
};
const transaction = jest.fn((callback: (client: typeof tx) => unknown) =>
  callback(tx),
);

interface FootprintData {
  modelVersion: string;
  days: number;
  from: string;
  to: string;
  total: number;
  totals: Record<string, number>;
  list: { date: string; counts: Record<string, number>; total: number }[];
}
function payload(res: { body: unknown }): {
  code: number;
  message: string;
  data: FootprintData | null;
} {
  return res.body as {
    code: number;
    message: string;
    data: FootprintData | null;
  };
}

const event = (
  id: bigint,
  type = 'task_create',
  refType = 'task',
  createdAt = new Date(Date.now() - 24 * 3_600_000),
) => ({
  id,
  userId: 1n,
  teamId: 8n,
  type,
  refType,
  refId: id,
  weight: new Prisma.Decimal(3),
  createdAt,
});

describe('个人协作足迹 HTTP 验收（真实 JWT/DTO/服务，替身数据库）', () => {
  let app: INestApplication;
  let token: string;
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({
        $transaction: transaction,
        // MeetingSummaryService.onModuleInit 会 updateMany 重置 pending 纪要，
        // 不 mock 会在 e2e 启动日志里刷 ERROR。
        meeting: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0, '127.0.0.1');
    token = await app.get(AuthService).sign({ userId: '1', username: '验收' });
  });
  beforeEach(() => {
    jest.clearAllMocks();
    tx.teamMember.findMany.mockResolvedValue([{ teamId: 8n }]);
    tx.activityLog.findMany.mockResolvedValue([]);
    tx.task.findMany.mockResolvedValue([]);
    tx.message.findMany.mockResolvedValue([]);
    tx.achievement.findMany.mockResolvedValue([]);
  });
  afterAll(async () => {
    await app.close();
  });
  // getHttpServer() 在 Nest 类型里返回 any，断言成 http.Server 供 supertest 使用
  const get = (path: string) =>
    request(app.getHttpServer() as Server)
      .get(`/api/v1/stats/footprint${path}`)
      .set('Authorization', `Bearer ${token}`);

  it('未登录/伪造令牌 401，不读数据库', async () => {
    await request(app.getHttpServer() as Server)
      .get('/api/v1/stats/footprint')
      .expect(401);
    await request(app.getHttpServer() as Server)
      .get('/api/v1/stats/footprint?days=30')
      .set('Authorization', 'Bearer fake')
      .expect(401);
    expect(transaction).not.toHaveBeenCalled();
  });

  it.each([
    '?days=1000',
    '?days=6',
    '?days=x',
    '?unexpected=1',
    '?days=30&days=7',
  ])('非法参数 %s', async (suffix) => {
    const res = await get(suffix).expect(400);
    expect(payload(res).code).toBe(400);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('返回契约形状：modelVersion/days/from/to/total/totals/list，默认 371 天', async () => {
    const yesterday = new Date(Date.now() - 24 * 3_600_000);
    tx.activityLog.findMany.mockResolvedValue([
      event(1n, 'task_create', 'task', yesterday),
      event(2n, 'literature_upload', 'literature', yesterday),
    ]);
    const to = beijingToday();
    const expectedDate = formatDateTime(yesterday).slice(0, 10);

    const res = await get('').expect(200);
    expect(payload(res).code).toBe(0);
    const data = payload(res).data!;
    expect(data.modelVersion).toBe(MODEL_VERSION);
    expect(data.days).toBe(371);
    expect(data.to).toBe(to);
    // from = to 往前推 days-1 天（窗口起点是 from 日的北京时间零点）
    expect(data.from).toBe(
      formatDateTime(
        new Date(
          new Date(`${to}T00:00:00Z`).getTime() - (370 * 24 + 8) * 3_600_000,
        ),
      ).slice(0, 10),
    );
    expect(data.total).toBe(2);
    // totals 固定六个维度键，键序同 D-1
    expect(Object.keys(data.totals)).toEqual(DIMENSIONS.map((d) => d.key));
    expect(data.totals).toEqual({
      task: 1,
      achievement: 0,
      milestone: 0,
      meeting: 0,
      literature: 1,
      discussion: 0,
    });
    // list 只含有有效行为的日期，升序
    expect(data.list).toEqual([
      {
        date: expectedDate,
        counts: {
          task: 1,
          achievement: 0,
          milestone: 0,
          meeting: 0,
          literature: 1,
          discussion: 0,
        },
        total: 2,
      },
    ]);
    // 流水读取范围：本人、本人在组、近 N 天（起点为 from 日北京时间零点）
    const expectedStart = new Date(
      new Date(`${data.to}T00:00:00Z`).getTime() - (370 * 24 + 8) * 3_600_000,
    );
    expect(tx.activityLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          teamId: { in: [8n] },
          userId: 1n,
          createdAt: { gte: expectedStart },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 50001,
      }),
    );
    expect(tx.teamMember.findMany).toHaveBeenCalledWith({
      where: { userId: 1n, deleted: 0, team: { deleted: 0 } },
      select: { teamId: true },
    });
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'RepeatableRead',
    });
  });

  it('没有任何有效行为时 list 为空数组、total 为 0', async () => {
    const res = await get('?days=7').expect(200);
    expect(payload(res).data).toMatchObject({
      days: 7,
      total: 0,
      list: [],
    });
    expect(Object.values(payload(res).data!.totals)).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
  });

  it('days 显式传值时生效', async () => {
    const res = await get('?days=30').expect(200);
    expect(payload(res).data!.days).toBe(30);
  });
});
