import { AiService } from './ai.service';

/**
 * AI 总结的单元测试（卡 M-1+，线③）。
 *
 * 重点测**解析**而不是网络调用——
 * `parseSummary` 是纯函数，靠它把模型输出变成 { topic, conclusion, todos }。
 * 模型输出的格式五花八门，这层必须扛住。
 */
function createService(overrides: Record<string, string> = {}) {
  const config = {
    get: jest.fn((key: string, defaultValue?: string) => {
      const map: Record<string, string> = {
        DEEPSEEK_API_KEY: 'test-key',
        DEEPSEEK_MODEL: 'deepseek-chat',
        DEEPSEEK_BASE_URL: 'https://api.deepseek.com',
        DEEPSEEK_TIMEOUT_MS: '60000',
        ...overrides,
      };
      return map[key] ?? defaultValue;
    }),
  };
  const service = new AiService(config as never);
  return { service, config };
}

/** 直接调私有方法测解析（避免真的发网络请求） */
function parse(
  service: AiService,
  raw: string,
): { topic: string; conclusion: string; todos: string[] } {
  return (
    service as unknown as {
      parseSummary(raw: string): {
        topic: string;
        conclusion: string;
        todos: string[];
      };
    }
  ).parseSummary(raw);
}

describe('AiService 配置', () => {
  it('配了 Key → isConfigured 为 true', () => {
    const { service } = createService();
    expect(service.isConfigured).toBe(true);
  });

  it('没配 Key → isConfigured 为 false', () => {
    const { service } = createService({ DEEPSEEK_API_KEY: '' });
    expect(service.isConfigured).toBe(false);
  });

  it('没配 Key 时调总结 → 明确报「未配置」，而不是发请求失败', async () => {
    const { service } = createService({ DEEPSEEK_API_KEY: '' });
    await expect(
      service.summarizeMeeting('讨论内容', '周会'),
    ).rejects.toMatchObject({ code: 400 });
    await expect(service.summarizeMeeting('讨论内容', '周会')).rejects.toThrow(
      /未配置 DEEPSEEK_API_KEY/,
    );
  });
});

describe('AiService.parseSummary', () => {
  it('标准 JSON → 正确解析三段', () => {
    const { service } = createService();
    const result = parse(
      service,
      JSON.stringify({
        topic: '模型选型',
        conclusion: '决定先用 ResNet 跑通基线',
        todos: ['张三整理数据集', '李四跑基线'],
      }),
    );
    expect(result.topic).toBe('模型选型');
    expect(result.conclusion).toBe('决定先用 ResNet 跑通基线');
    expect(result.todos).toEqual(['- [ ] 张三整理数据集', '- [ ] 李四跑基线']);
  });

  it('带 ```json 代码块围栏 → 照样解析（模型很爱加围栏）', () => {
    const { service } = createService();
    const result = parse(
      service,
      '```json\n{"topic":"A","conclusion":"B","todos":[]}\n```',
    );
    expect(result.topic).toBe('A');
    expect(result.conclusion).toBe('B');
    expect(result.todos).toEqual([]);
  });

  it('非法 JSON → 抛错（不把半截内容当纪要存进去）', () => {
    const { service } = createService();
    expect(() => parse(service, '这不是 JSON')).toThrow(/不是合法 JSON/);
  });

  it('todos 是字符串（模型吐成一段文本）→ 按行拆开', () => {
    const { service } = createService();
    const result = parse(
      service,
      JSON.stringify({
        topic: 'A',
        conclusion: 'B',
        todos: '整理数据\n跑实验',
      }),
    );
    expect(result.todos).toEqual(['- [ ] 整理数据', '- [ ] 跑实验']);
  });

  it('todos 里已经有 "- [ ] " 前缀 → 不重复加前缀', () => {
    const { service } = createService();
    const result = parse(
      service,
      JSON.stringify({
        topic: 'A',
        conclusion: 'B',
        todos: ['- [ ] 整理数据', '* [x] 跑实验'],
      }),
    );
    expect(result.todos).toEqual(['- [ ] 整理数据', '- [ ] 跑实验']);
  });

  it('重复的待办 → 去重', () => {
    const { service } = createService();
    const result = parse(
      service,
      JSON.stringify({
        topic: 'A',
        conclusion: 'B',
        todos: ['整理数据', '整理数据'],
      }),
    );
    expect(result.todos).toEqual(['- [ ] 整理数据']);
  });

  it('缺字段 → 不崩，缺的给空值', () => {
    const { service } = createService();
    const result = parse(service, JSON.stringify({ topic: '只有主题' }));
    expect(result.topic).toBe('只有主题');
    expect(result.conclusion).toBe('');
    expect(result.todos).toEqual([]);
  });

  it('不是对象的 JSON → 抛错', () => {
    const { service } = createService();
    expect(() => parse(service, '"就是个字符串"')).toThrow(/不是对象/);
  });
});
