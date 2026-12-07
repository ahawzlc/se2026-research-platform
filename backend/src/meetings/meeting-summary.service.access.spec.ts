import { MeetingSummaryService } from './meeting-summary.service';
import { PrismaService } from '../prisma/prisma.service';
import { AiService, AiCallError } from '../ai/ai.service';
import { RealtimeService } from '../realtime/realtime.service';
import { TasksService } from '../tasks/tasks.service';
import { ConfigService } from '@nestjs/config';
import { SUMMARY_STATUS } from '../ai/ai.constants';

/**
 * 会议纪要服务的**权限 / 状态机**链路（卡 M-1+，线③）。
 *
 * 之前这个 spec 只测了纯函数（renderMinutes / parseMinutes），
 * requireMeeting / summarize / uploadMaterial 这条链路零覆盖——
 * 二轮评审（B1/B2/S1/S2）指出的四个问题都落在这条链上，所以这里补齐。
 */

/** 会议行快照（含 include 的 project） */
interface MeetingRow {
  id: bigint;
  projectId: bigint;
  title: string;
  content: string | null;
  minutes: string | null;
  minutesStatus: string | null;
  minutesSource: string | null;
  minutesError: string | null;
  minutesFileId: bigint | null;
  minutesUpdatedBy: bigint | null;
  minutesUpdatedAt: Date | null;
  deleted: number;
  project: {
    id: bigint;
    teamId: bigint;
    name: string;
    deleted: number;
  };
}

/** file 行快照 */
interface FileRow {
  id: bigint;
  originalName: string;
  storedPath: string;
  size: number;
  uploaderId: bigint;
  deleted: number;
}

function buildMeeting(overrides: Partial<MeetingRow> = {}): MeetingRow {
  return {
    id: 5n,
    projectId: 3n,
    title: '周会',
    content: '讨论进度',
    minutes: null,
    minutesStatus: SUMMARY_STATUS.NONE,
    minutesSource: null,
    minutesError: null,
    minutesFileId: null,
    minutesUpdatedBy: null,
    minutesUpdatedAt: null,
    deleted: 0,
    project: { id: 3n, teamId: 7n, name: '感知实验组', deleted: 0 },
    ...overrides,
  };
}

function buildFile(overrides: Partial<FileRow> = {}): FileRow {
  return {
    id: 42n,
    originalName: 'notes.md',
    storedPath: 'uploads/notes.md',
    size: 128,
    uploaderId: 1n,
    deleted: 0,
    ...overrides,
  };
}

/**
 * 建一套**带状态**的 mock。
 *
 * 为什么要状态化：`summarize()` 的关键断言是「错误文案有没有落库」，
 * 而落库后 get() 要能读回来。纯 mockResolvedValue 读的都是初始行，
 * 测不出写没写进去。
 */
function createService() {
  const state = { meeting: buildMeeting() };

  const prisma = {
    meeting: {
      findFirst: jest
        .fn<Promise<MeetingRow | null>, [unknown]>()
        .mockImplementation(() => Promise.resolve(state.meeting)),
      update: jest
        .fn<Promise<MeetingRow>, [unknown]>()
        .mockImplementation((args: unknown) => {
          const data = (args as { data?: Partial<MeetingRow> }).data ?? {};
          state.meeting = { ...state.meeting, ...data };
          return Promise.resolve(state.meeting);
        }),
      /** 条件更新：模拟「目标是 pending 就抢不到」的语义 */
      updateMany: jest
        .fn<Promise<{ count: number }>, [unknown]>()
        .mockImplementation((args: unknown) => {
          const data = (args as { data?: Partial<MeetingRow> }).data ?? {};
          const where = (
            args as { where?: { NOT?: { minutesStatus?: string } } }
          ).where;
          const target = where?.NOT?.minutesStatus;
          if (target !== undefined && state.meeting.minutesStatus === target) {
            return Promise.resolve({ count: 0 });
          }
          state.meeting = { ...state.meeting, ...data };
          return Promise.resolve({ count: 1 });
        }),
    },
    conversation: {
      findFirst: jest
        .fn<Promise<{ id: bigint } | null>, [unknown]>()
        .mockResolvedValue(null),
    },
    file: {
      findFirst: jest.fn<Promise<FileRow | null>, [unknown]>(),
    },
    teamMember: {
      findFirst: jest.fn<Promise<unknown>, [unknown]>(),
      findMany: jest
        .fn<Promise<Array<{ userId: bigint }>>, [unknown]>()
        .mockResolvedValue([]),
    },
    message: {
      findMany: jest.fn<Promise<unknown[]>, [unknown]>().mockResolvedValue([]),
    },
  };
  const ai = {
    isConfigured: true,
    summarizeMeeting: jest.fn<Promise<unknown>, [string, string]>(),
  };
  const realtime = {
    emitToUser: jest.fn(),
  };
  const tasks = {
    create: jest.fn<Promise<{ id: string }>, [string, unknown]>(),
  };
  const service = new MeetingSummaryService(
    prisma as unknown as PrismaService,
    ai as unknown as AiService,
    { get: jest.fn() } as unknown as ConfigService,
    realtime as unknown as RealtimeService,
    tasks as unknown as TasksService,
  );
  return { service, prisma, ai, realtime, tasks, state };
}

async function expectBizError(
  promise: Promise<unknown>,
  code: number,
  message: string,
) {
  await expect(promise).rejects.toMatchObject({ code, message });
}

describe('MeetingSummaryService 权限校验（红线 9）', () => {
  it('非本组成员 → 403', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findFirst.mockResolvedValue(null);

    await expectBizError(service.get('99', '5'), 403, '无权访问该会议');
  });

  it('软删项目下的会议 → 404', async () => {
    const { service, prisma, state } = createService();
    state.meeting = buildMeeting({
      project: { id: 3n, teamId: 7n, name: '感知实验组', deleted: 1 },
    });
    prisma.teamMember.findFirst.mockResolvedValue({ id: 1n });

    await expectBizError(service.get('99', '5'), 404, '会议不存在');
  });

  it('会议本身软删 → 404', async () => {
    const { service, prisma } = createService();
    prisma.meeting.findFirst.mockResolvedValue(null);

    await expectBizError(service.get('99', '5'), 404, '会议不存在');
  });
});

describe('MeetingSummaryService.uploadMaterial 文件归属（B1）', () => {
  it('挂别人上传的文件 → 403', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findFirst.mockResolvedValue({ id: 1n });
    // 文件存在，但上传者不是我
    prisma.file.findFirst.mockResolvedValue(buildFile({ uploaderId: 777n }));

    await expectBizError(
      service.uploadMaterial('99', '5', '42'),
      403,
      '只能上传自己上传的文件作为会议材料',
    );
    // 关键：不允许把文件挂上去
    expect(prisma.meeting.update).not.toHaveBeenCalled();
  });

  it('文件不存在 → 400', async () => {
    const { service, prisma } = createService();
    prisma.teamMember.findFirst.mockResolvedValue({ id: 1n });
    prisma.file.findFirst.mockResolvedValue(null);

    await expectBizError(
      service.uploadMaterial('99', '5', '42'),
      400,
      '文件不存在',
    );
  });
});

describe('MeetingSummaryService.summarize 并发守卫（S1）', () => {
  it('已有一次生成在进行中 → 409', async () => {
    const { service, prisma, ai, state } = createService();
    state.meeting = buildMeeting({ minutesStatus: SUMMARY_STATUS.PENDING });
    prisma.teamMember.findFirst.mockResolvedValue({ id: 1n });

    await expectBizError(
      service.summarize('99', '5'),
      409,
      '会议纪要正在生成中，请稍候再试',
    );
    // 关键：抢不到锁就不能调 AI（不烧配额）
    expect(ai.summarizeMeeting).not.toHaveBeenCalled();
  });

  it('抢到 pending 时才调 AI', async () => {
    const { service, prisma, ai } = createService();
    prisma.teamMember.findFirst.mockResolvedValue({ id: 1n });
    ai.summarizeMeeting.mockResolvedValue({
      topic: '主题',
      conclusion: '结论',
      todos: ['- [ ] 干一件事'],
    });

    await service.summarize('99', '5');

    expect(ai.summarizeMeeting).toHaveBeenCalled();
  });
});

describe('MeetingSummaryService.summarize 错误脱敏（B2）', () => {
  it('上游 4xx 时 minutes_error 不含上游响应体', async () => {
    const { service, prisma, ai } = createService();
    prisma.teamMember.findFirst.mockResolvedValue({ id: 1n });
    // 上游 401，响应体里回显了 key
    ai.summarizeMeeting.mockRejectedValue(
      new AiCallError(
        'AI 服务调用失败（HTTP 401），请稍后重试或联系管理员',
        'DeepSeek 返回 401：{"error":{"message":"Incorrect API key provided: sk-SECRET"}}',
      ),
    );

    const result = await service.summarize('99', '5');

    // 对外只给脱敏文案
    expect(result.minutesError).toBe(
      'AI 服务调用失败（HTTP 401），请稍后重试或联系管理员',
    );
    // 关键：上游响应体一个字都不能漏进用户可见字段
    expect(result.minutesError).not.toContain('sk-SECRET');
    expect(result.minutesError).not.toContain('Incorrect API key');
  });
});
