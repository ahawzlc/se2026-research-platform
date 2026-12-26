import { parseMinutes, renderMinutes } from './meeting-summary.service';

/**
 * 纪要正文解析（卡 M-1+，线③）。
 *
 * 纪要是**人可编辑**的 Markdown，所以解析必须宽容：
 * 小节标题可能写成 `## 主题` 或 `### 主题`，也可能整个缺小节。
 */
describe('renderMinutes', () => {
  it('渲染成含主题/结论/待办三小节的 Markdown', () => {
    const md = renderMinutes('模型选型', '决定先跑基线', ['- [ ] 整理数据']);
    expect(md).toContain('## 主题');
    expect(md).toContain('模型选型');
    expect(md).toContain('## 结论');
    expect(md).toContain('决定先跑基线');
    expect(md).toContain('## 待办');
    expect(md).toContain('- [ ] 整理数据');
  });

  it('没有待办 → 待办小节写「（无）」而不是留空', () => {
    const md = renderMinutes('A', 'B', []);
    expect(md).toContain('（无）');
  });

  it('缺主题 / 缺结论 → 用兜底文案，不留空小节', () => {
    const md = renderMinutes('', '', []);
    expect(md).toContain('未形成明确主题');
    expect(md).toContain('本次会议未形成明确结论');
  });
});

describe('parseMinutes', () => {
  it('解析出主题 / 结论 / 待办', () => {
    const md = renderMinutes('模型选型', '决定先跑基线', [
      '- [ ] 整理数据',
      '- [ ] 跑实验',
    ]);
    const parsed = parseMinutes(md);
    expect(parsed.topic).toBe('模型选型');
    expect(parsed.conclusion).toBe('决定先跑基线');
    expect(parsed.todos).toEqual(['- [ ] 整理数据', '- [ ] 跑实验']);
  });

  it('空纪要 → 三个字段都为空', () => {
    expect(parseMinutes(null)).toEqual({
      topic: '',
      conclusion: '',
      todos: [],
    });
    expect(parseMinutes('')).toEqual({ topic: '', conclusion: '', todos: [] });
    expect(parseMinutes('   ')).toEqual({
      topic: '',
      conclusion: '',
      todos: [],
    });
  });

  it('三级标题（### 主题）也能解析', () => {
    const parsed = parseMinutes('### 主题\n某主题\n### 待办\n- [ ] 干一件事');
    expect(parsed.topic).toBe('某主题');
    expect(parsed.todos).toEqual(['- [ ] 干一件事']);
  });

  it('已勾选的待办（- [x]）也收进来，统一成未勾选样式', () => {
    const parsed = parseMinutes('## 待办\n- [x] 做完了的\n- [ ] 没做完的');
    expect(parsed.todos).toEqual(['- [ ] 做完了的', '- [ ] 没做完的']);
  });

  it('没有小节标记 → 全部为空（不乱猜）', () => {
    const parsed = parseMinutes('就是一段普通文字，没有小节');
    expect(parsed.topic).toBe('');
    expect(parsed.conclusion).toBe('');
    expect(parsed.todos).toEqual([]);
  });

  it('非待办格式的行不收进待办列表', () => {
    const parsed = parseMinutes(
      '## 待办\n- [ ] 正常的\n这是一行说明\n* 普通的星号项',
    );
    expect(parsed.todos).toEqual(['- [ ] 正常的']);
  });
});
