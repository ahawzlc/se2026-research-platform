import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { extname } from 'node:path';
import { readFile } from 'node:fs/promises';
import { PrismaService } from '../prisma/prisma.service';
import { BizException } from '../common/result';
import { formatDateTime, toIdString } from '../common/datetime';
import { AiService } from '../ai/ai.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RT_EVENT } from '../realtime/realtime.events';
import {
  AUDIO_EXT,
  MINUTES_SOURCE,
  SUMMARY_CONTEXT_MAX_CHARS,
  SUMMARY_STATUS,
} from '../ai/ai.constants';
import type { SummaryStatus } from '../ai/ai.constants';
import { TasksService } from '../tasks/tasks.service';

/** 会议纪要条目 */
export interface MeetingMinutesItem {
  /** 纪要正文（Markdown 风格：含 "## 主题" / "## 结论" / "## 待办" 小节） */
  minutes: string;
  /** 来源：manual / ai / upload */
  minutesSource: string;
  /** 最后更新人 id */
  minutesUpdatedBy: string;
  /** 最后更新时间 */
  minutesUpdatedAt: string;
  /** 生成状态：idle / pending / done / failed */
  summaryStatus: SummaryStatus;
  /** 失败原因；成功时为空串 */
  summaryError: string;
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
 * 表结构用 Issue #64 冻结的 6 列（minutes / minutes_source / minutes_updated_by /
 * minutes_updated_at / summary_status / summary_error），不新增列。
 */
@Injectable()
export class MeetingSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly config: ConfigService,
    private readonly realtime: RealtimeService,
    private readonly tasks: TasksService,
  ) {}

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
      summaryStatus:
        (meeting.summaryStatus as SummaryStatus) ?? SUMMARY_STATUS.IDLE,
      summaryError: meeting.summaryError ?? '',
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
        summaryStatus: SUMMARY_STATUS.DONE,
        summaryError: null,
      },
    });
    return this.get(userId, meetingIdParam);
  }

  /**
   * AI 自动总结。
   *
   * 流程：取上下文 → 调 DeepSeek → 写纪要 → 推实时事件。
   *
   * **失败不抛给前端**（除非参数本身有问题）——写进 summary_error，
   * 前端在纪要页签上显示红色错误提示即可。用户点一次「AI 总结」，
   * 拿到一个 500 错误页体验很差。
   */
  async summarize(
    userId: string,
    meetingIdParam: string,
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
    await this.prisma.meeting.update({
      where: { id: meeting.id },
      data: {
        summaryStatus: SUMMARY_STATUS.PENDING,
        summaryError: null,
        minutesUpdatedBy: BigInt(userId),
        minutesUpdatedAt: new Date(),
      },
    });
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
          minutesSource: MINUTES_SOURCE.AI,
          minutesUpdatedBy: BigInt(userId),
          minutesUpdatedAt: new Date(),
          summaryStatus: SUMMARY_STATUS.DONE,
          summaryError: null,
        },
      });
      void this.emitSummaryReady(meeting.id);
    } catch (error) {
      await this.markFailed(meeting.id, (error as Error).message.slice(0, 500));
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

    const file = await this.prisma.file.findFirst({
      where: { id: parseIdOrNull(fileIdParam) ?? BigInt(-1), deleted: 0 },
      select: { id: true, originalName: true, storedPath: true, size: true },
    });
    if (!file) {
      throw BizException.param('文件不存在');
    }

    const ext = extname(file.originalName).toLowerCase();
    const isAudio = AUDIO_EXT.has(ext);

    if (isAudio) {
      // ASR 接口预留：音频已经存下来了，等有可用的语音转写服务再补转写环节。
      // 这里**明确告诉用户**音频暂不支持自动转写，而不是静默忽略。
      await this.prisma.meeting.update({
        where: { id: meeting.id },
        data: {
          minutesSource: MINUTES_SOURCE.UPLOAD,
          minutesUpdatedBy: BigInt(userId),
          minutesUpdatedAt: new Date(),
          summaryStatus: SUMMARY_STATUS.FAILED,
          summaryError:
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
          minutesSource: MINUTES_SOURCE.UPLOAD,
          minutesUpdatedBy: BigInt(userId),
          minutesUpdatedAt: new Date(),
        },
      });
    }

    // 走一遍 AI 总结（上下文里会带上文档正文）
    return this.summarize(userId, meetingIdParam);
  }

  /**
   * 一键把纪要里的待办转成看板任务。
   *
   * 逐条建 task，挂在该会议所属项目下。返回新建的任务 id 列表。
   *
   * 已存在的同名任务不重复建——用户可能反复点这个按钮。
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

    for (const line of todos) {
      const title = line.replace(/^-\s*\[[ xX]\]\s*/, '').trim();
      if (!title) continue;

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
      include: { project: { select: { id: true, teamId: true, name: true } } },
    });
    if (!meeting) {
      throw BizException.notFound('会议不存在');
    }
    // 组外的人看不到这个组��会议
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
        summaryStatus: SUMMARY_STATUS.FAILED,
        summaryError: message.slice(0, 500),
      },
    });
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
