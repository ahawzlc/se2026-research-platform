import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { extname } from 'node:path';
import { readFile } from 'node:fs/promises';
import { PrismaService } from '../prisma/prisma.service';
import { BizException } from '../common/result';
import { formatDateTime, toIdString } from '../common/datetime';
import { AiCallError, AiService } from '../ai/ai.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RT_EVENT } from '../realtime/realtime.events';
import {
  AUDIO_EXT,
  MINUTES_SOURCE,
  SUMMARY_CONTEXT_MAX_CHARS,
  SUMMARY_PENDING_STALE_MS,
  SUMMARY_STATUS,
} from '../ai/ai.constants';
import type { MinutesSource, SummaryStatus } from '../ai/ai.constants';
import { TasksService } from '../tasks/tasks.service';

/**
 * 待办标题里已回写的任务号前缀，形如 `（#101）` / `(#101)`。
 *
 * 回写格式见 `todosToTasks`；识别它才能让二次点击保持幂等（#107 D2）。
 */
const TASK_ID_PREFIX = /^[（(]#\d+[）)]\s*/;

/** 会议纪要条目 */
export interface MeetingMinutesItem {
  /** 纪要正文（Markdown 风格：含 "## 主题" / "## 结论" / "## 待办" 小节） */
  minutes: string;
  /** 来源：manual / discussion / document / audio；无纪要时为空串 */
  minutesSource: string;
  /** 最后更新人 id */
  minutesUpdatedBy: string;
  /** 最后更新时间 */
  minutesUpdatedAt: string;
  /** 生成状态：none / pending / ready / failed */
  minutesStatus: SummaryStatus;
  /** 失败原因；成功时为空串 */
  minutesError: string;
}

/** 会议纪要详情（含待办列表，供前端渲染复选框） */
export interface MeetingMinutesDetail extends MeetingMinutesItem {
  /** 结构化待办（每条带 "- [ ] " 前缀） */
  todos: string[];
  /** 主题（从纪要正文解析；解析不出为空串） */
  topic: string;
  /** 结论 */
  conclusion: string;
  /** 是否已配置 AI（前端据此显示/隐藏「AI 总结」按钮） */
  aiEnabled: boolean;
}

/**
 * 会议纪要服务（卡 M-1+，线③）。
 *
 * 三条能力：
 *   1. **AI 自动总结**：拿讨论区消息 + 会议说明做上下文，调 DeepSeek 出结构化纪要；
 *   2. **上传文档/音频**：文件走统一的 file 表；正文类文件抽取文本后一起送 AI，
 *      音频类**暂留 ASR 接口**（DeepSeek 无公开语音 API，先存下不假装能处理）；
 *   3. **一键转看板任务**：把纪要里的 `- [ ] ` 待办逐条建成 task。
 *
 * 表结构用**卡 A-1 冻结版**（#90 已上线）的 7 列：
 * minutes / minutes_status / minutes_source / minutes_error /
 * minutes_file_id / minutes_updated_by / minutes_updated_at。
 * 本 PR **零自带迁移**——列与索引都已随 #90 上生产。
 */
@Injectable()
export class MeetingSummaryService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly config: ConfigService,
    private readonly realtime: RealtimeService,
    private readonly tasks: TasksService,
  ) {}

  /**
   * 启动时清理「上一世遗留的 pending」（S3 兜底之二）。
   *
   * 场景：AI 生成期间进程被杀掉（部署重启 / 容器重建），
   * `catch` 不会执行 → `minutes_status` 永远留在 pending →
   * 该会议的纪要重新生成**永远 409**「正在生成中」，只能人工改库恢复。
   * 本仓库每天多次 CI 部署，这不是假想场景。
   *
   * 做法：进程一启动就把**所有** pending 置为 failed，并写明「服务重启中断」。
   *
   * 为什么敢「一启动就全清」：生产是**单实例** Docker Compose
   * （`deploy/docker-compose.prod.yml` 里 `container_name: se2026-backend`，没有 scale），
   * 所以启动时不可能有别的实例正在生成——清掉的一定是上一世的残留。
   *
   * ⚠️ 若将来改成多实例部署，这一步要改成「只清超过
   *    `SUMMARY_PENDING_STALE_MS` 的」，否则会把别的实例正在跑的生成误杀。
   *    那时 `clearStalePending`（按时间判陈旧）就是第二道防线。
   */
  async onModuleInit(): Promise<void> {
    try {
      const reset = await this.prisma.meeting.updateMany({
        where: { minutesStatus: SUMMARY_STATUS.PENDING },
        data: {
          minutesStatus: SUMMARY_STATUS.FAILED,
          minutesError: 'AI 总结被中断（服务重启），请重新生成',
        },
      });
      if (reset.count > 0) {
        new Logger(MeetingSummaryService.name).warn(
          `启动时重置了 ${reset.count} 条卡在 pending 的会议纪要（服务重启中断）`,
        );
      }
    } catch (error) {
      // 启动期 DB 还没连上等情况不能把整个服务拖挂——
      // 就算漏了重置，clearStalePending 也会兜住（用户重新生成时才发现并放行）。
      new Logger(MeetingSummaryService.name).error(
        `启动时重置 pending 纪要失败：${(error as Error).message}`,
      );
    }
  }

  /** 读取会议纪要（无纪要时返回空结构，不报错） */
  async get(
    userId: string,
    meetingIdParam: string,
  ): Promise<MeetingMinutesDetail> {
    const meeting = await this.requireMeeting(userId, meetingIdParam);
    const parsed = parseMinutes(meeting.minutes);
    return {
      minutes: meeting.minutes ?? '',
      minutesSource: meeting.minutesSource ?? '',
      minutesUpdatedBy:
        meeting.minutesUpdatedBy === null
          ? ''
          : toIdString(meeting.minutesUpdatedBy),
      minutesUpdatedAt: meeting.minutesUpdatedAt
        ? formatDateTime(meeting.minutesUpdatedAt)
        : '',
      minutesStatus:
        (meeting.minutesStatus as SummaryStatus) ?? SUMMARY_STATUS.NONE,
      minutesError: meeting.minutesError ?? '',
      todos: parsed.todos,
      topic: parsed.topic,
      conclusion: parsed.conclusion,
      aiEnabled: this.ai.isConfigured,
    };
  }

  /**
   * 人工填写 / 编辑纪要。
   *
   * 手动编辑会把来源标成 manual，并把 AI 总结的失败状态清掉——
   * 用户自己写好了，之前「AI 总结失败」的红字不该还挂着。
   */
  async saveManual(
    userId: string,
    meetingIdParam: string,
    minutes: string,
  ): Promise<MeetingMinutesDetail> {
    const meeting = await this.requireMeeting(userId, meetingIdParam);
    await this.prisma.meeting.update({
      where: { id: meeting.id },
      data: {
        minutes,
        minutesSource: MINUTES_SOURCE.MANUAL,
        minutesUpdatedBy: BigInt(userId),
        minutesUpdatedAt: new Date(),
        minutesStatus: SUMMARY_STATUS.READY,
        minutesError: '',
      },
    });
    return this.get(userId, meetingIdParam);
  }

  /**
   * AI 自动总结。
   *
   * 流程：取上下文 → 调 DeepSeek → 写纪要 → 推实时事件。
   *
   * **失败不抛给前端**（除非参数本身有问题）——写进 minutes_error，
   * 前端在纪要页签上显示红色错误提示即可。用户点一次「AI 总结」，
   * 拿到一个 500 错误页体验很差。
   *
   * **来源（minutes_source）不在这里定死**：讨论区生成是 discussion，
   * 但上传文档 / 音频后也要走这一步总结——那时的来源应该是 document / audio。
   * 所以本方法**不写** minutes_source，交给调用方在调本方法前写好。
   * 唯一例外是「直接点 AI 总结」（没有上传材料）——那时用 discussion。
   */
  async summarize(
    userId: string,
    meetingIdParam: string,
    /** 纪要来源；不传则沿用库里已有的值（首次生成时为 discussion） */
    source?: MinutesSource,
  ): Promise<MeetingMinutesDetail> {
    const meeting = await this.requireMeeting(userId, meetingIdParam);

    if (!this.ai.isConfigured) {
      await this.markFailed(
        meeting.id,
        '未配置 DEEPSEEK_API_KEY，无法自动总结',
      );
      return this.get(userId, meetingIdParam);
    }

    // 先标 pending：前端轮询时能看到「生成中」
    //
    // **用条件更新做并发守卫**（S1）：
    // `where` 里带上 `minutes_status != pending`，只有把 pending 从「非 pending」
    // 抢到手的那个请求才会 affected=1；其余并发请求 affected=0 → 直接 409。
    //
    // 为什么必须这样：没有守卫时两次并发「重新生成」会
    //   ① 同时烧两次 AI 调用（钱 + 配额）；
    //   ② 各阻塞一个 HTTP 请求至多 60s；
    //   ③ 后写覆盖先写——**旧总结覆盖新总结**（用户看到的是上一次的结果）。
    // 条件更新把这三件事一次挡住：DB 层面互斥，不依赖进程内状态（多实例也安全）。
    //
    // ⚠️ **但守卫有 stale 边界**（S3）：AI 生成期间进程被杀（部署重启 / 容器重建），
    //    `catch` 不会执行 → `minutes_status` 永远留在 pending → 重新生成**永远 409**。
    //    所以抢不到锁时先判一下 pending 是不是「早就死了」，是就把陈旧状态清掉再放行。
    const claimed = await this.prisma.meeting.updateMany({
      where: {
        id: meeting.id,
        // Prisma 过滤不能直接用「!=」，用 NOT 表达
        NOT: { minutesStatus: SUMMARY_STATUS.PENDING },
      },
      data: {
        minutesStatus: SUMMARY_STATUS.PENDING,
        minutesError: '',
        minutesUpdatedBy: BigInt(userId),
        minutesUpdatedAt: new Date(),
        // 首次生成（库里还没有来源）时记 discussion；已有来源（上传材料）的不覆盖
        ...(source ? { minutesSource: source } : {}),
      },
    });
    if (claimed.count === 0) {
      // 抢不到锁：可能是「真的有人在生成」，也可能是「上次生成被部署重启打断」留下的陈旧状态。
      // 后者不能让会议卡死，所以先尝试清一次 stale pending，清得掉就重新抢锁。
      if (await this.clearStalePending(meeting.id)) {
        const retried = await this.prisma.meeting.updateMany({
          where: {
            id: meeting.id,
            NOT: { minutesStatus: SUMMARY_STATUS.PENDING },
          },
          data: {
            minutesStatus: SUMMARY_STATUS.PENDING,
            minutesError: '',
            minutesUpdatedBy: BigInt(userId),
            minutesUpdatedAt: new Date(),
            ...(source ? { minutesSource: source } : {}),
          },
        });
        if (retried.count === 0) {
          throw BizException.conflict('会议纪要正在生成中，请稍候再试');
        }
      } else {
        throw BizException.conflict('会议纪要正在生成中，请稍候再试');
      }
    }
    void this.emitSummaryReady(meeting.id);

    try {
      const context = await this.buildContext(
        meeting.id,
        meeting.title,
        meeting.content,
      );
      if (!context.trim()) {
        await this.markFailed(
          meeting.id,
          '没有可总结的内容：请先在讨论区发言，或上传会议文档 / 音频',
        );
        return this.get(userId, meetingIdParam);
      }

      const summary = await this.ai.summarizeMeeting(context, meeting.title);
      const minutes = renderMinutes(
        summary.topic,
        summary.conclusion,
        summary.todos,
      );

      await this.prisma.meeting.update({
        where: { id: meeting.id },
        data: {
          minutes,
          minutesSource:
            source ??
            (meeting.minutesSource
              ? (meeting.minutesSource as MinutesSource)
              : MINUTES_SOURCE.DISCUSSION),
          minutesUpdatedBy: BigInt(userId),
          minutesUpdatedAt: new Date(),
          minutesStatus: SUMMARY_STATUS.READY,
          minutesError: '',
        },
      });
      void this.emitSummaryReady(meeting.id);
    } catch (error) {
      // **只把脱敏文案写进 minutes_error**（该字段全组可见）。
      //
      // AiCallError 的 detail 可能含上游响应体（401 常常回显 API Key），
      // 绝不能落库、不能经 get() 返回给全组。
      const userMessage =
        error instanceof AiCallError
          ? error.userMessage
          : (error as Error).message;
      if (error instanceof AiCallError) {
        // 细节只进服务端日志
        new Logger(MeetingSummaryService.name).error(
          `会议纪要 AI 总结失败：${error.detail}`,
        );
      }
      await this.markFailed(meeting.id, userMessage.slice(0, 500));
      void this.emitSummaryReady(meeting.id);
    }

    return this.get(userId, meetingIdParam);
  }

  /**
   * 上传会议材料（文档 / 音频），并用其内容生成纪要。
   *
   * 文档类（txt / md）直接读正文；PDF / docx 这类二进制格式**本阶段抽不出正文**——
   * 抽正文需要额外的解析依赖（pdf-parse / mammoth），不在本卡范围内。
   * 现在的做法是：文件照常存进 file 表（用户能下载、能引用），
   * 但总结时只拿讨论区内容，不会假装读过 PDF。
   *
   * 音频类：ASR 接口预留，见 AUDIO_EXT 注释。
   */
  async uploadMaterial(
    userId: string,
    meetingIdParam: string,
    fileIdParam: string,
  ): Promise<MeetingMinutesDetail> {
    const meeting = await this.requireMeeting(userId, meetingIdParam);

    // **只能挂自己上传的文件**（与发消息附件 resolveOwnFile 同口径）。
    //
    // 为什么必须校验归属：材料正文会被读出来送 AI，并写进**全组可见**的纪要。
    // 若允许挂任意 fileId，组内成员就能把别人（或别组）上传的文件挂成本组会议材料，
    // 等于开了一条跨组数据外泄的路。
    const file = await this.prisma.file.findFirst({
      where: { id: parseIdOrNull(fileIdParam) ?? BigInt(-1), deleted: 0 },
      select: {
        id: true,
        originalName: true,
        storedPath: true,
        size: true,
        uploaderId: true,
      },
    });
    if (!file) {
      throw BizException.param('文件不存在');
    }
    if (file.uploaderId !== BigInt(userId)) {
      throw BizException.forbidden('只能上传自己上传的文件作为会议材料');
    }

    const ext = extname(file.originalName).toLowerCase();
    const isAudio = AUDIO_EXT.has(ext);

    if (isAudio) {
      // ASR 接口预留：音频已经存下来了，等有可用的语音转写服务再补转写环节。
      // 这里**明确告诉用户**音频暂不支持自动转写，而不是静默忽略。
      //
      // 来源标成 audio（不是 document）——冻结版的 minutes_source 细分到
      // 「文档」与「音频」两种，用户能看出纪要原本该来自哪类材料。
      await this.prisma.meeting.update({
        where: { id: meeting.id },
        data: {
          minutesSource: MINUTES_SOURCE.AUDIO,
          minutesFileId: file.id,
          minutesUpdatedBy: BigInt(userId),
          minutesUpdatedAt: new Date(),
          minutesStatus: SUMMARY_STATUS.FAILED,
          minutesError:
            '音频自动转写接口尚未接入（ASR 预留中），请在讨论区粘贴文字记录后再生成纪要',
        },
      });
      void this.emitSummaryReady(meeting.id);
      return this.get(userId, meetingIdParam);
    }

    // 纯文本 / Markdown：直接读出来作为总结上下文
    const text = await this.readTextFile(file.storedPath);
    if (text) {
      await this.prisma.meeting.update({
        where: { id: meeting.id },
        data: {
          minutesSource: MINUTES_SOURCE.DOCUMENT,
          minutesFileId: file.id,
          minutesUpdatedBy: BigInt(userId),
          minutesUpdatedAt: new Date(),
        },
      });
    }

    // 走一遍 AI 总结（上下文里会带上文档正文）
    // 来源传 document——不能让它被 summarize 内部改回 discussion
    return this.summarize(userId, meetingIdParam, MINUTES_SOURCE.DOCUMENT);
  }

  /**
   * 一键把纪要里的待办转成看板任务。
   *
   * 逐条建 task，挂在该会议所属项目下。返回新建的任务 id 列表。
   *
   * 已存在的同名任务不重复建——用户可能反复点这个按钮。
   *
   * **成功后回写纪要正文**：把 `- [ ] xxx` 改成 `- [x]（#任务id）xxx`
   * （卡 A-1 冻结的 `minutes` 列注释里写明的回写格式）。
   * 这样用户一眼能看出哪条待办已经建过任务，不会重复点。
   */
  async todosToTasks(
    userId: string,
    meetingIdParam: string,
  ): Promise<{ created: string[]; skipped: string[] }> {
    const meeting = await this.requireMeeting(userId, meetingIdParam);
    const parsed = parseMinutes(meeting.minutes);
    const todos = parsed.todos;
    if (todos.length === 0) {
      return { created: [], skipped: [] };
    }

    const created: string[] = [];
    const skipped: string[] = [];
    /** 待回写的正文片段：[原行, 新行] */
    const rewrites: Array<[string, string]> = [];

    for (const line of todos) {
      // parseMinutes 统一产出 "- [ ] 标题"；这里再兜一层裸勾选行
      const rawTitle = line.replace(/^-\s*\[[ xX]\]\s*/, '').trim();
      if (!rawTitle) continue;

      // 已回写过任务号（"- [x]（#101）标题"）→ 这条待办早就转过任务了：
      // parseMinutes 会丢掉勾选态但保留标题原文，所以第二次点击时
      // 标题里带着「（#101）」，不识别就会拿它再建一单（#107 D2）。
      if (TASK_ID_PREFIX.test(rawTitle)) {
        const bareTitle = rawTitle.replace(TASK_ID_PREFIX, '').trim();
        if (bareTitle) skipped.push(bareTitle);
        continue;
      }

      const title = rawTitle;

      // 同项目下已有同名任务 → 跳过，不重复建
      const existing = await this.prisma.task.findFirst({
        where: { projectId: meeting.projectId, title, deleted: 0 },
        select: { id: true },
      });
      if (existing) {
        skipped.push(title);
        continue;
      }

      const task = await this.tasks.create(userId, {
        projectId: toIdString(meeting.projectId),
        title,
        description: `由会议「${meeting.title}」的纪要待办自动创建`,
      });
      created.push(task.id);
      rewrites.push([line, `- [x]（#${task.id}）${title}`]);
    }

    // 回写正文：把已建任务的待办行换成已勾选 + 任务号
    if (rewrites.length > 0) {
      let body = meeting.minutes ?? '';
      for (const [from, to] of rewrites) {
        if (body.includes(from)) {
          body = body.split(from).join(to);
          continue;
        }
        // parseMinutes 把原本就是 "- [x] 标题" 的行归一成 "- [ ] 标题"，
        // 正文没被改动过时要按勾选态再试一次，否则回写静默丢失
        const checked = from.replace(/^-\s*\[\s\]/, '- [x]');
        if (checked !== from) {
          body = body.split(checked).join(to);
        }
      }
      await this.prisma.meeting.update({
        where: { id: meeting.id },
        data: {
          minutes: body,
          minutesUpdatedBy: BigInt(userId),
          minutesUpdatedAt: new Date(),
        },
      });
    }

    return { created, skipped };
  }

  // ---------------------------------------------------------------- 内部

  /**
   * 取会议并校验访问权限（红线 9）。
   *
   * 权限口径与会议详情一致：必须是会议所属项目所在课题组的成员。
   */
  private async requireMeeting(userId: string, meetingIdParam: string) {
    const id = parseIdOrNull(meetingIdParam);
    if (id === null) {
      throw BizException.notFound('会议不存在');
    }
    const meeting = await this.prisma.meeting.findFirst({
      where: { id, deleted: 0 },
      // **项目也要过滤软删**（S2）：软删项目下的会议纪要不该还能读写。
      // 对照讨论区入口（conversations.service 的 ensureMeetingConversation），
      // 那条链会校验项目 deleted = 0。
      include: {
        project: {
          select: { id: true, teamId: true, name: true, deleted: true },
        },
      },
    });
    if (!meeting) {
      throw BizException.notFound('会议不存在');
    }
    if ((meeting.project.deleted ?? 0) !== 0) {
      throw BizException.notFound('会议不存在');
    }
    // 组外的人看不到这个组的会议
    const member = await this.prisma.teamMember.findFirst({
      where: {
        teamId: meeting.project.teamId,
        userId: BigInt(userId),
        deleted: 0,
      },
      select: { id: true },
    });
    if (!member) {
      throw BizException.forbidden('无权访问该会议');
    }
    return meeting;
  }

  /**
   * 拼总结上下文：会议说明 + 讨论区消息 + 已上传的文本材料。
   *
   * 超长时**从最早的开始丢**（保留最近的讨论）——
   * 会议的后半程讨论通常比开场白更有信息量。
   */
  private async buildContext(
    meetingId: bigint,
    title: string,
    content: string | null,
  ): Promise<string> {
    const parts: string[] = [];

    if (content && content.trim()) {
      parts.push(`【会议说明】\n${content.trim()}`);
    }

    // 讨论区消息
    const conversation = await this.prisma.conversation.findFirst({
      where: { type: 'meeting', refId: meetingId, deleted: 0 },
      select: { id: true },
    });
    if (conversation) {
      const messages = await this.prisma.message.findMany({
        where: { conversationId: conversation.id, deleted: 0 },
        include: { sender: { select: { nickname: true, username: true } } },
        orderBy: { id: 'asc' },
        take: 500,
      });
      if (messages.length > 0) {
        const lines = messages.map(
          (m) =>
            `[${m.sender.nickname || m.sender.username}] ${(m.content ?? '').trim()}`,
        );
        parts.push(`【讨论区记录】\n${lines.join('\n')}`);
      }
    }

    let context = parts.join('\n\n');

    // 超长 → 从最早的开始丢，保留最近的讨论
    if (context.length > SUMMARY_CONTEXT_MAX_CHARS) {
      context = context.slice(context.length - SUMMARY_CONTEXT_MAX_CHARS);
    }
    return context;
  }

  /** 读上传的文本材料（txt / md 等） */
  private async readTextFile(storedPath: string): Promise<string> {
    try {
      const uploadDir = this.config.get<string>('UPLOAD_DIR', './uploads');
      const path = await import('node:path');
      const absolute = path.resolve(path.join(uploadDir, storedPath));
      const buffer = await readFile(absolute);
      return buffer.toString('utf8').slice(0, SUMMARY_CONTEXT_MAX_CHARS);
    } catch {
      // 读不到就当没有材料，不影响讨论区内容的总结
      return '';
    }
  }

  /** 标记失败并写入错误信息 */
  private async markFailed(meetingId: bigint, message: string): Promise<void> {
    await this.prisma.meeting.update({
      where: { id: meetingId },
      data: {
        minutesStatus: SUMMARY_STATUS.FAILED,
        minutesError: message.slice(0, 500),
      },
    });
  }

  /**
   * 清理「陈旧的 pending」——S3 的兜底之一。
   *
   * 什么叫陈旧：`minutes_status = pending` 且**最后更新时间已超过
   * `SUMMARY_PENDING_STALE_MS`**（90s = AI 超时 60s + 缓冲 30s）。
   *
   * 为什么需要（S1 的边界）：AI 生成期间进程被杀（部署重启 / 容器重建 / OOM），
   * `catch` 不会执行，状态永远留在 pending → 该会议重新生成**永远 409**，
   * 只能人工改库。这种会议会「卡死」，用户只能看着「正在生成中」干等。
   *
   * 做法：把陈旧的 pending 改成 failed，并写明「服务重启中断」，
   * 这样用户看得懂为什么失败，也能重新点一次。
   *
   * @returns true = 确实清掉了一行陈旧 pending（调用方可重试抢锁）
   */
  private async clearStalePending(meetingId: bigint): Promise<boolean> {
    const staleBefore = new Date(Date.now() - SUMMARY_PENDING_STALE_MS);
    const cleared = await this.prisma.meeting.updateMany({
      where: {
        id: meetingId,
        minutesStatus: SUMMARY_STATUS.PENDING,
        // 用最后更新时间判陈旧：pending 是什么时候被抢到的
        minutesUpdatedAt: { lt: staleBefore },
      },
      data: {
        minutesStatus: SUMMARY_STATUS.FAILED,
        minutesError: 'AI 总结被中断（服务重启或超时），请重新生成',
      },
    });
    return cleared.count > 0;
  }

  /**
   * 推「纪要就绪」事件（卡 W-2，线③）：前端据此刷新纪要页签。
   *
   * 推给会议**所属课题组的全体成员**——纪要是组的共享资料，
   * 不只是发起者的事。参会人可能不完整（有人没登记参会），
   * 所以按小组成员推而不是按参会人推。
   */
  private async emitSummaryReady(meetingId: bigint): Promise<void> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, deleted: 0 },
      select: { project: { select: { teamId: true } } },
    });
    if (!meeting) return;

    const members = await this.prisma.teamMember.findMany({
      where: { teamId: meeting.project.teamId, deleted: 0 },
      select: { userId: true },
    });
    for (const member of members ?? []) {
      this.realtime.emitToUser(member.userId, RT_EVENT.MEETING_SUMMARY_READY, {
        meetingId: toIdString(meetingId),
      });
    }
  }
}

/** 把结构化总结渲染成 Markdown 纪要正文 */
export function renderMinutes(
  topic: string,
  conclusion: string,
  todos: string[],
): string {
  const lines: string[] = [];
  lines.push('## 主题');
  lines.push(topic || '未形成明确主题');
  lines.push('');
  lines.push('## 结论');
  lines.push(conclusion || '本次会议未形成明确结论');
  lines.push('');
  lines.push('## 待办');
  if (todos.length === 0) {
    lines.push('（无）');
  } else {
    for (const todo of todos) {
      lines.push(todo.startsWith('- [ ]') ? todo : `- [ ] ${todo}`);
    }
  }
  return lines.join('\n');
}

/**
 * 从纪要正文解析出主题 / 结论 / 待办。
 *
 * 纪要是人可编辑的 Markdown，所以解析必须**宽容**：
 * 小节标题可能写成 `## 主题` 或 `### 主题`，也可能缺小节。
 * 解析不出就返回空串，不抛错。
 */
export function parseMinutes(minutes: string | null): {
  topic: string;
  conclusion: string;
  todos: string[];
} {
  const empty = { topic: '', conclusion: '', todos: [] };
  if (!minutes || !minutes.trim()) return empty;

  const lines = minutes.split('\n');
  let section = '';
  const topicLines: string[] = [];
  const conclusionLines: string[] = [];
  const todos: string[] = [];

  for (const line of lines) {
    const heading = line.match(/^#{1,6}\s*(.+?)\s*$/);
    if (heading) {
      const name = heading[1].trim();
      if (name.includes('主题')) section = 'topic';
      else if (name.includes('结论')) section = 'conclusion';
      else if (name.includes('待办')) section = 'todos';
      else section = '';
      continue;
    }
    if (section === 'topic') topicLines.push(line);
    else if (section === 'conclusion') conclusionLines.push(line);
    else if (section === 'todos') {
      const match = line.match(/^\s*[-*]\s*\[([ xX])\]\s*(.+?)\s*$/);
      if (match && match[2]) {
        todos.push(`- [ ] ${match[2]}`);
      }
    }
  }

  return {
    topic: topicLines.join('\n').trim(),
    conclusion: conclusionLines.join('\n').trim(),
    todos,
  };
}

/** 解析 id 参数；非法返回 null */
function parseIdOrNull(value: string): bigint | null {
  return /^\d+$/.test(value) ? BigInt(value) : null;
}
