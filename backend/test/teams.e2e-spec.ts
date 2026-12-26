import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { PrismaService } from '../src/prisma/prisma.service';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { API_PREFIX } from '../src/common/result';
import { TeamsService } from '../src/teams/teams.service';

interface Envelope<T> {
  code: number;
  message: string;
  data: T | null;
}

function envelope<T>(res: { body: unknown }): Envelope<T> {
  return res.body as Envelope<T>;
}

/**
 * 课题组退出与成员管理 HTTP 层 e2e（Issue #77）：
 * 验证路由挂载、鉴权（401）、DTO ValidationPipe 拦截（防 PR #8 漏 import DTO 类坑）
 * 与统一返回信封，不依赖真实数据库。
 */
describe('课题组退出与成员管理 (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;

  const teamsStub = {
    leaveTeam: jest.fn(),
    transferOwner: jest.fn(),
    removeMember: jest.fn(),
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue({
        ping: jest.fn().mockResolvedValue(true),
        // MeetingSummaryService.onModuleInit 会 updateMany 重置 pending 纪要，
        // 不 mock 会在 e2e 启动日志里刷 ERROR。
        meeting: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      })
      .overrideProvider(TeamsService)
      .useValue(teamsStub)
      .compile();

    app = moduleFixture.createNestApplication();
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

    const tokenRes = await request(app.getHttpServer())
      .post(`/${API_PREFIX}/auth/dev-token`)
      .send({ userId: '1', username: 'owner_demo' })
      .expect(201);
    token = envelope<{ token: string }>(tokenRes).data?.token ?? '';
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it('未登录访问退出/转让/移除接口均返回 401', async () => {
    await request(app.getHttpServer())
      .post(`/${API_PREFIX}/teams/7/leave`)
      .expect(401);
    await request(app.getHttpServer())
      .put(`/${API_PREFIX}/teams/7/owner`)
      .send({ newOwnerUserId: '2' })
      .expect(401);
    await request(app.getHttpServer())
      .delete(`/${API_PREFIX}/teams/7/members/2`)
      .expect(401);
  });

  it('PUT /teams/:id/owner 的 DTO 校验拦截非法参数与多余字段（400）', async () => {
    const badFormat = await request(app.getHttpServer())
      .put(`/${API_PREFIX}/teams/7/owner`)
      .set('Authorization', `Bearer ${token}`)
      .send({ newOwnerUserId: 'not-a-number' })
      .expect(400);
    expect(envelope<null>(badFormat).code).toBe(400);

    const missing = await request(app.getHttpServer())
      .put(`/${API_PREFIX}/teams/7/owner`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(400);
    expect(envelope<null>(missing).code).toBe(400);

    const extra = await request(app.getHttpServer())
      .put(`/${API_PREFIX}/teams/7/owner`)
      .set('Authorization', `Bearer ${token}`)
      .send({ newOwnerUserId: '2', hacker: true })
      .expect(400);
    expect(envelope<null>(extra).code).toBe(400);
    expect(teamsStub.transferOwner).not.toHaveBeenCalled();
  });

  it('合法请求透传给 TeamsService 并返回统一信封', async () => {
    teamsStub.leaveTeam.mockResolvedValue({ left: true, dissolved: false });
    const leaveRes = await request(app.getHttpServer())
      .post(`/${API_PREFIX}/teams/7/leave`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(
      envelope<{ left: boolean; dissolved: boolean }>(leaveRes),
    ).toMatchObject({
      code: 0,
      data: { left: true, dissolved: false },
    });
    expect(teamsStub.leaveTeam).toHaveBeenCalledWith('7', '1');

    teamsStub.transferOwner.mockResolvedValue({
      userId: '2',
      username: 'member_demo',
      nickname: '成员',
      avatar: '',
      email: '',
      role: 'owner',
      joinedAt: '2026-12-03 10:00:00',
    });
    const transferRes = await request(app.getHttpServer())
      .put(`/${API_PREFIX}/teams/7/owner`)
      .set('Authorization', `Bearer ${token}`)
      .send({ newOwnerUserId: '2' })
      .expect(200);
    expect(envelope<{ role: string }>(transferRes).data?.role).toBe('owner');
    expect(teamsStub.transferOwner).toHaveBeenCalledWith('7', '1', {
      newOwnerUserId: '2',
    });

    teamsStub.removeMember.mockResolvedValue({ removed: true });
    const removeRes = await request(app.getHttpServer())
      .delete(`/${API_PREFIX}/teams/7/members/3`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(envelope<{ removed: boolean }>(removeRes).data?.removed).toBe(true);
    expect(teamsStub.removeMember).toHaveBeenCalledWith('7', '1', '3');
  });
});
