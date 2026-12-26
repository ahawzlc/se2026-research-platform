import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTaskDto, ListTasksQueryDto, UpdateTaskDto } from './task.dto';

/**
 * 任务列表 mine 参数的回归单测。
 *
 * 背景（2026-11-30 自测发现的缺陷）：原实现同时写了
 *   @Type(() => Boolean) 与 @IsString()
 * 查询串传进来的是字符串 'true'，Boolean('true') 先把它变成布尔 true，
 * 随后 @IsString() 必然失败 → 前端勾选「只看我负责的」100% 报
 * 「mine must be a string」。现改为与 community 模块一致的布尔语义。
 */
describe('ListTasksQueryDto.mine', () => {
  // 模拟 main.ts 的 ValidationPipe({ transform: true })
  const parse = async (raw: Record<string, unknown>) => {
    const dto = plainToInstance(ListTasksQueryDto, raw);
    const errors = await validate(dto);
    return { dto, errors };
  };

  it("mine='true'（查询串原样）应通过校验并转为布尔 true", async () => {
    const { dto, errors } = await parse({ mine: 'true' });
    expect(errors).toHaveLength(0);
    expect(dto.mine).toBe(true);
  });

  it("mine='false' 应通过校验并转为布尔 false", async () => {
    const { dto, errors } = await parse({ mine: 'false' });
    expect(errors).toHaveLength(0);
    expect(dto.mine).toBe(false);
  });

  it('不传 mine 时默认为 false', async () => {
    const { dto, errors } = await parse({});
    expect(errors).toHaveLength(0);
    expect(dto.mine).toBe(false);
  });

  it('mine 与 page/size 组合传入时都应正常解析', async () => {
    const { dto, errors } = await parse({
      mine: 'true',
      page: '2',
      size: '10',
    });
    expect(errors).toHaveLength(0);
    expect(dto.mine).toBe(true);
    expect(dto.page).toBe(2);
    expect(dto.size).toBe(10);
  });
});

describe('任务负责人数组 DTO', () => {
  it('创建与更新允许空数组清空，也接受多个字符串 id', async () => {
    for (const dto of [
      plainToInstance(CreateTaskDto, {
        projectId: '1',
        title: '多人任务',
        assigneeIds: ['2', '3'],
      }),
      plainToInstance(UpdateTaskDto, { assigneeIds: [] }),
    ]) {
      expect(await validate(dto)).toHaveLength(0);
    }
  });

  it('负责人数组拒绝非字符串成员与超过 50 人', async () => {
    const malformed = plainToInstance(CreateTaskDto, {
      projectId: '1',
      title: '非法任务',
      assigneeIds: ['2', 3],
    });
    const oversized = plainToInstance(UpdateTaskDto, {
      assigneeIds: Array.from({ length: 51 }, (_, index) => String(index + 1)),
    });
    expect(await validate(malformed)).not.toHaveLength(0);
    expect(await validate(oversized)).not.toHaveLength(0);
  });
});
