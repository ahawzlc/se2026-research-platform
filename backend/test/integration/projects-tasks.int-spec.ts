/** T-1b：真实 JWT/HTTP/DTO/Prisma/MySQL，无 Provider 替换、无 jest mock。 */
import request from 'supertest';
import type { TaskItem, PageData } from '../../src/tasks/tasks.service';
import type {
  ProjectDetail,
  ProjectItem,
} from '../../src/projects/projects.service';
import type { StatsService } from '../../src/activity/analysis/stats.service';
import { envelope, maybe } from './setup';
import { ProjectTaskFixture } from './projects-tasks.fixture';

type Method = 'get' | 'post' | 'put' | 'delete';
type Stats = Awaited<ReturnType<StatsService['summary']>>;
type Details = Awaited<ReturnType<StatsService['details']>>;

maybe('项目与任务链真库集成（线④ T-1b）', () => {
  const f = new ProjectTaskFixture();
  const alice = () => f.users[0];
  const member = () => f.users[1];
  const bob = () => f.users[2];
  let teamA: string;
  let teamB: string;
  let project: ProjectItem;

  beforeAll(async () => {
    await f.init();
  });
  afterAll(async () => {
    await f.close();
  });

  async function http<T>(
    method: Method,
    path: string,
    body: object = {},
    token = alice().token,
    status = 200,
  ): Promise<T> {
    let operation = request(f.app.getHttpServer())[method](`/api/v1${path}`);
    if (token) operation = operation.set('Authorization', `Bearer ${token}`);
    operation = method === 'get' ? operation.query(body) : operation.send(body);
    const response = await operation.expect(status);
    const result = envelope<T>(response);
    expect(result.code).toBe(status < 400 ? 0 : status);
    if (status >= 400) expect(result.data).toBeNull();
    return result.data as T;
  }
  const task = (title = 'T-1b 任务') =>
    http<TaskItem>(
      'post',
      '/tasks',
      { projectId: project.id, title },
      alice().token,
      201,
    );
  const state = (id: string, status: string, token = alice().token) =>
    http<TaskItem>('put', `/tasks/${id}/status`, { status }, token);
  const stats = () =>
    http<Stats>('get', '/stats/contribution', { teamId: teamA });
  const details = () =>
    http<Details>('get', '/stats/contribution/details', {
      teamId: teamA,
      dimension: 'task',
      size: 100,
    });
  const list = (query: object = {}, token = alice().token) =>
    http<PageData<TaskItem>>('get', '/tasks', { size: 100, ...query }, token);
  const logs = (id: string) =>
    f.prisma.activityLog.findMany({
      where: { teamId: BigInt(teamA), refType: 'task', refId: BigInt(id) },
      orderBy: { id: 'asc' },
    });

  beforeEach(async () => {
    ({ teamA, teamB } = await f.teams());
    project = await http<ProjectItem>(
      'post',
      '/projects',
      { teamId: teamA, name: 'T-1b 项目' },
      alice().token,
      201,
    );
  });

  it('建项目→未指派任务→指派同组成员→doing→done，落库与项目统计一致', async () => {
    expect(project).toMatchObject({
      teamId: teamA,
      memberCount: 1,
      taskTotal: 0,
    });
    expect(
      await f.prisma.projectMember.count({
        where: {
          projectId: BigInt(project.id),
          userId: BigInt(alice().userId),
          deleted: 0,
        },
      }),
    ).toBe(1);
    const created = await task();
    expect(created).toMatchObject({
      projectId: project.id,
      assignees: [],
      status: 'todo',
      sortOrder: 100,
    });
    const assigned = await http<TaskItem>('put', `/tasks/${created.id}`, {
      assigneeIds: [member().userId, alice().userId],
      title: '同组成员负责',
      dueDate: '2026-12-01',
    });
    expect(assigned).toMatchObject({
      title: '同组成员负责',
      dueDate: '2026-12-01',
    });
    expect(assigned.assignees.map((assignee) => assignee.userId)).toEqual([
      member().userId,
      alice().userId,
    ]);
    await state(created.id, 'doing', member().token);
    expect(await state(created.id, 'done', member().token)).toMatchObject({
      status: 'done',
    });
    expect(
      await f.prisma.taskAssignee.findMany({
        where: { taskId: BigInt(created.id), deleted: 0 },
        orderBy: { id: 'asc' },
      }),
    ).toMatchObject([
      { userId: BigInt(member().userId), deleted: 0 },
      { userId: BigInt(alice().userId), deleted: 0 },
    ]);
    expect(
      await f.prisma.task.findUnique({ where: { id: BigInt(created.id) } }),
    ).toMatchObject({
      status: 'done',
      deleted: 0,
    });
    expect(
      await http<ProjectDetail>('get', `/projects/${project.id}`),
    ).toMatchObject({ taskTotal: 1, taskTodo: 0, taskDoing: 0, taskDone: 1 });
    const rows = await logs(created.id);
    expect(
      rows.map((row) => [row.type, row.userId.toString(), Number(row.weight)]),
    ).toEqual([
      ['task_create', alice().userId, 3],
      ['task_done', member().userId, 3],
    ]);
  });

  it('重复完成不重复计分；另一成员回退撤销原完成人，再完成恢复有效流水', async () => {
    const created = await task();
    await state(created.id, 'done', member().token);
    await state(created.id, 'done', member().token);
    expect(
      (await logs(created.id)).filter((row) => row.type === 'task_done'),
    ).toHaveLength(1);
    await state(created.id, 'doing');
    expect(
      (await logs(created.id))
        .find((row) => row.type === 'task_done')
        ?.weight.toString(),
    ).toBe('0');
    await state(created.id, 'done', member().token);
    const done = (await logs(created.id)).filter(
      (row) => row.type === 'task_done',
    );
    expect(done).toHaveLength(2);
    expect(done.map((row) => Number(row.weight))).toEqual([0, 3]);
    expect(
      (await details()).list
        .filter((row) => row.refId === created.id && row.type === 'task_done')
        .map((row) => row.counted)
        .sort(),
    ).toEqual([false, true]);
  });

  it('真实分页与状态/负责人过滤：total按权限和条件计数，第二页无遗漏', async () => {
    const first = await task('第一页');
    const second = await task('第二页');
    const third = await task('另一状态');
    for (const id of [first.id, second.id, third.id])
      await http('put', `/tasks/${id}`, { assigneeIds: [member().userId] });
    await state(third.id, 'doing');
    const query = {
      projectId: project.id,
      status: 'todo',
      assigneeId: member().userId,
      size: 1,
    };
    const page1 = await list({ ...query, page: 1 });
    const page2 = await list({ ...query, page: 2 });
    expect(page1).toMatchObject({ total: 2, page: 1, size: 1 });
    expect(page2.total).toBe(2);
    expect([...page1.list, ...page2.list].map((row) => row.id)).toEqual([
      first.id,
      second.id,
    ]);
    expect((await list({ ...query, page: 3 })).list).toEqual([]);
    expect(
      await list({ projectId: project.id, assigneeId: bob().userId }),
    ).toMatchObject({ total: 0, list: [] });
  });

  it('多负责人可按任一负责人查询并同步 F-3 mine；替换移除后重新添加恢复原行', async () => {
    const created = await http<TaskItem>(
      'post',
      '/tasks',
      {
        projectId: project.id,
        title: '多人共同负责',
        assigneeIds: [member().userId, member().userId, alice().userId],
      },
      alice().token,
      201,
    );
    expect(created.assignees.map((assignee) => assignee.userId)).toEqual([
      member().userId,
      alice().userId,
    ]);
    for (const userId of [member().userId, alice().userId]) {
      expect(
        (await list({ projectId: project.id, assigneeId: userId })).list.map(
          (row) => row.id,
        ),
      ).toContain(created.id);
    }
    expect(
      (
        await list({ projectId: project.id, mine: true }, member().token)
      ).list.map((row) => row.id),
    ).toContain(created.id);

    const original = await f.prisma.taskAssignee.findFirstOrThrow({
      where: { taskId: BigInt(created.id), userId: BigInt(member().userId) },
    });
    await http('put', `/tasks/${created.id}`, {
      assigneeIds: [alice().userId],
    });
    expect(
      await f.prisma.taskAssignee.findUnique({ where: { id: original.id } }),
    ).toMatchObject({ deleted: 1 });

    await http('put', `/tasks/${created.id}`, {
      assigneeIds: [member().userId, alice().userId],
    });
    expect(
      await f.prisma.taskAssignee.findUnique({ where: { id: original.id } }),
    ).toMatchObject({ deleted: 0 });
    expect(
      await f.prisma.taskAssignee.count({
        where: { taskId: BigInt(created.id), userId: BigInt(member().userId) },
      }),
    ).toBe(1);
  });

  it('任务逻辑删除：行保留、列表/详情/项目计数排除，完成贡献变为inactive_task', async () => {
    const created = await task();
    await http('put', `/tasks/${created.id}`, {
      assigneeIds: [alice().userId],
    });
    await state(created.id, 'done');
    expect((await stats()).sampleSize).toBe(2);
    await http('delete', `/tasks/${created.id}`);
    expect(
      await f.prisma.task.findUnique({ where: { id: BigInt(created.id) } }),
    ).toMatchObject({ deleted: 1, status: 'done' });
    expect(await list({ projectId: project.id })).toMatchObject({
      total: 0,
      list: [],
    });
    await http('get', `/tasks/${created.id}`, {}, alice().token, 404);
    expect(
      (await list({ assigneeId: alice().userId, status: 'done' })).list.map(
        (row) => row.id,
      ),
    ).not.toContain(created.id);
    expect(
      await http<ProjectDetail>('get', `/projects/${project.id}`),
    ).toMatchObject({ taskTotal: 0, taskDone: 0 });
    expect(
      (await details()).list.find((row) => row.type === 'task_done'),
    ).toMatchObject({
      refId: created.id,
      counted: false,
      reason: 'inactive_task',
      source: null,
    });
    // docs/03规定历史task_create保留，不能把sampleSize错误断言为0。
    expect((await stats()).sampleSize).toBe(1);
    expect(await logs(created.id)).toHaveLength(2);
  });

  it('项目逻辑删除：任务不级联改删，但项目/任务列表、详情、计数与来源均不可见', async () => {
    const created = await task();
    await http('put', `/tasks/${created.id}`, {
      assigneeIds: [member().userId],
    });
    await state(created.id, 'done');
    const kept = await http<ProjectItem>(
      'post',
      '/projects',
      { teamId: teamA, name: '保留的对照项目' },
      alice().token,
      201,
    );
    const keptTask = await http<TaskItem>(
      'post',
      '/tasks',
      { projectId: kept.id, title: '保留任务' },
      alice().token,
      201,
    );
    const before = await stats();
    await http('delete', `/projects/${project.id}`);
    expect(
      await f.prisma.project.findUnique({ where: { id: BigInt(project.id) } }),
    ).toMatchObject({ deleted: 1 });
    expect(
      await f.prisma.task.findUnique({ where: { id: BigInt(created.id) } }),
    ).toMatchObject({ deleted: 0, status: 'done' });
    const projects = await http<PageData<ProjectItem>>('get', '/projects', {
      size: 100,
    });
    expect(projects.list.map((row) => row.id)).not.toContain(project.id);
    expect(projects.list.find((row) => row.id === kept.id)).toMatchObject({
      taskTotal: 1,
      taskTodo: 1,
    });
    for (const query of [
      {},
      { projectId: project.id },
      { assigneeId: member().userId },
      { status: 'done' },
    ]) {
      expect((await list(query)).list.map((row) => row.id)).not.toContain(
        created.id,
      );
    }
    expect(await list({ projectId: project.id })).toMatchObject({
      total: 0,
      list: [],
    });
    expect(
      (await list({ projectId: kept.id })).list.map((row) => row.id),
    ).toEqual([keptTask.id]);
    for (const path of [
      `/projects/${project.id}`,
      `/projects/${project.id}/members`,
      `/projects/${project.id}/milestones`,
      `/tasks/${created.id}`,
      `/tasks/${created.id}/comments`,
    ]) {
      await http('get', path, {}, alice().token, 404);
    }
    await http(
      'post',
      '/tasks',
      { projectId: project.id, title: '不应创建' },
      alice().token,
      404,
    );
    await http(
      'put',
      `/tasks/${created.id}/status`,
      { status: 'doing' },
      alice().token,
      404,
    );
    await http(
      'put',
      `/tasks/${created.id}`,
      { title: '已删项目不能改任务' },
      alice().token,
      404,
    );
    await http(
      'put',
      `/tasks/${created.id}/order`,
      { beforeSortOrder: 200, afterSortOrder: 400 },
      alice().token,
      404,
    );
    await http('delete', `/tasks/${created.id}`, {}, alice().token, 404);
    expect(
      await f.prisma.task.count({ where: { projectId: BigInt(project.id) } }),
    ).toBe(1);
    const after = await stats();
    expect(after.sampleSize).toBe(before.sampleSize - 1);
    const rows = (await details()).list.filter(
      (row) => row.refId === created.id,
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.source === null)).toBe(true);
    expect(rows.find((row) => row.type === 'task_done')).toMatchObject({
      counted: false,
      reason: 'inactive_task',
      countedWeight: 0,
    });
    expect(await logs(created.id)).toHaveLength(2);
  });

  it('跨组列表不泄漏：攻击者有自己的组及任务；外组即使指派本人也不可见', async () => {
    const a = await task('A组保密任务');
    const b = await http<ProjectItem>(
      'post',
      '/projects',
      { teamId: teamB, name: 'B组对照' },
      bob().token,
      201,
    );
    const own = await http<TaskItem>(
      'post',
      '/tasks',
      { projectId: b.id, title: 'B组自己的任务', assigneeIds: [bob().userId] },
      bob().token,
      201,
    );
    // 故意构造历史异常数据，校验权限不被负责人过滤绕过；不是业务授权操作。
    await f.prisma.taskAssignee.create({
      data: { taskId: BigInt(a.id), userId: BigInt(bob().userId) },
    });
    const tasks = await list({}, bob().token);
    expect(tasks.list.map((row) => row.id)).toContain(own.id);
    expect(tasks.list.map((row) => row.id)).not.toContain(a.id);
    expect(await list({ projectId: project.id }, bob().token)).toMatchObject({
      total: 0,
      list: [],
    });
    expect(
      (await list({ assigneeId: bob().userId }, bob().token)).list.map(
        (row) => row.id,
      ),
    ).not.toContain(a.id);
    const projects = await http<PageData<ProjectItem>>(
      'get',
      '/projects',
      { size: 100 },
      bob().token,
    );
    expect(projects.list.map((row) => row.id)).toContain(b.id);
    expect(projects.list.map((row) => row.id)).not.toContain(project.id);
    await http(
      'get',
      '/stats/contribution',
      { teamId: teamA },
      bob().token,
      403,
    );
    await http(
      'get',
      '/stats/contribution/details',
      { teamId: teamA },
      bob().token,
      403,
    );
  });

  it.each<Method>(['post', 'get', 'put', 'delete'])(
    '跨组项目%s返回403且数据未变',
    async (method) => {
      const path = method === 'post' ? '/projects' : `/projects/${project.id}`;
      const before = await f.prisma.project.findUniqueOrThrow({
        where: { id: BigInt(project.id) },
      });
      const count = await f.prisma.project.count({
        where: { teamId: BigInt(teamA) },
      });
      await http(
        method,
        path,
        method === 'post'
          ? { teamId: teamA, name: '越权项目' }
          : method === 'put'
            ? { name: '越权改名' }
            : {},
        bob().token,
        403,
      );
      expect(
        await f.prisma.project.findUniqueOrThrow({
          where: { id: BigInt(project.id) },
        }),
      ).toEqual(before);
      expect(
        await f.prisma.project.count({ where: { teamId: BigInt(teamA) } }),
      ).toBe(count);
    },
  );

  it.each<[Method, string, object]>([
    ['post', '/tasks', { title: '越权新建' }],
    ['get', '/tasks/:id', {}],
    ['put', '/tasks/:id', { title: '越权修改' }],
    ['put', '/tasks/:id/status', { status: 'done' }],
    ['put', '/tasks/:id/order', { beforeSortOrder: 200, afterSortOrder: 400 }],
    ['delete', '/tasks/:id', {}],
  ])('跨组任务%s %s返回403且业务/流水未变', async (method, route, payload) => {
    const created = await task();
    const where = { projectId: BigInt(project.id) };
    const before = await f.prisma.task.findUniqueOrThrow({
      where: { id: BigInt(created.id) },
    });
    const beforeLogs = await logs(created.id);
    await http(
      method,
      route.replace(':id', created.id),
      method === 'post' ? { projectId: project.id, ...payload } : payload,
      bob().token,
      403,
    );
    expect(
      await f.prisma.task.findUniqueOrThrow({ where: { id: before.id } }),
    ).toEqual(before);
    expect(await f.prisma.task.count({ where })).toBe(1);
    expect(await logs(created.id)).toEqual(beforeLogs);
  });

  it('真实uk_project_member拦重复；HTTP重复409、移除后复用同一行恢复', async () => {
    const path = `/projects/${project.id}/members`;
    await http('post', path, { userId: member().userId }, alice().token, 201);
    const where = {
      projectId: BigInt(project.id),
      userId: BigInt(member().userId),
    };
    const row = await f.prisma.projectMember.findFirstOrThrow({ where });
    await expect(
      f.prisma.projectMember.create({ data: where }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await http('post', path, { userId: member().userId }, alice().token, 409);
    await http('delete', `${path}/${member().userId}`);
    expect(
      await f.prisma.projectMember.findUnique({ where: { id: row.id } }),
    ).toMatchObject({ deleted: 1 });
    await http('post', path, { userId: member().userId }, alice().token, 201);
    expect(await f.prisma.projectMember.findFirst({ where })).toMatchObject({
      id: row.id,
      deleted: 0,
    });
    expect(await f.prisma.projectMember.count({ where })).toBe(1);
  });

  it('移除最后一名项目成员返回 409 且行未软删；多成员时移除非最后一名仍成功', async () => {
    const path = `/projects/${project.id}/members`;
    const aliceWhere = {
      projectId: BigInt(project.id),
      userId: BigInt(alice().userId),
    };
    await http('delete', `${path}/${alice().userId}`, {}, alice().token, 409);
    const aliceRow = await f.prisma.projectMember.findFirstOrThrow({
      where: aliceWhere,
    });
    expect(aliceRow).toMatchObject({ deleted: 0 });
    await http('post', path, { userId: member().userId }, alice().token, 201);
    await http('delete', `${path}/${member().userId}`);
    expect(
      await f.prisma.projectMember.findFirstOrThrow({
        where: {
          projectId: BigInt(project.id),
          userId: BigInt(member().userId),
        },
      }),
    ).toMatchObject({ deleted: 1 });
    expect(
      await f.prisma.projectMember.findUnique({ where: { id: aliceRow.id } }),
    ).toMatchObject({ deleted: 0 });
  });

  it('项目名称无唯一约束：同组同名创建成功且id不同，不虚构409要求', async () => {
    const second = await http<ProjectItem>(
      'post',
      '/projects',
      { teamId: teamA, name: project.name },
      alice().token,
      201,
    );
    expect(second.id).not.toBe(project.id);
    expect(
      await f.prisma.project.count({
        where: { teamId: BigInt(teamA), name: project.name, deleted: 0 },
      }),
    ).toBe(2);
  });

  it('负责人必须为有效同组成员；非法指派400且任务/创建流水未增加', async () => {
    await http(
      'post',
      '/tasks',
      { projectId: project.id, title: '非法指派', assigneeIds: [bob().userId] },
      alice().token,
      400,
    );
    expect(
      await f.prisma.task.count({ where: { projectId: BigInt(project.id) } }),
    ).toBe(0);
    expect(
      await f.prisma.activityLog.count({ where: { teamId: BigInt(teamA) } }),
    ).toBe(0);
    const created = await task();
    await http(
      'put',
      `/tasks/${created.id}`,
      { assigneeIds: [bob().userId] },
      alice().token,
      400,
    );
    expect(
      await f.prisma.taskAssignee.findMany({
        where: { taskId: BigInt(created.id) },
      }),
    ).toEqual([]);
  });

  it('成员关系被逻辑删除后，旧JWT不再能读写该组项目和任务', async () => {
    const created = await task();
    await http('get', `/tasks/${created.id}`, {}, member().token);
    await f.prisma.teamMember.updateMany({
      where: { teamId: BigInt(teamA), userId: BigInt(member().userId) },
      data: { deleted: 1 },
    });
    await http('get', `/projects/${project.id}`, {}, member().token, 403);
    await http(
      'put',
      `/tasks/${created.id}/status`,
      { status: 'done' },
      member().token,
      403,
    );
    expect(await list({ projectId: project.id }, member().token)).toMatchObject(
      { total: 0, list: [] },
    );
    expect(
      await f.prisma.task.findUnique({ where: { id: BigInt(created.id) } }),
    ).toMatchObject({ status: 'todo' });
  });

  it('无组用户列表为空；未登录项目/任务接口返回401', async () => {
    const token = f.users[3].token;
    expect(await list({}, token)).toMatchObject({ list: [], total: 0 });
    expect(
      await http<PageData<ProjectItem>>('get', '/projects', {}, token),
    ).toMatchObject({ list: [], total: 0 });
    await http('get', '/projects', {}, '', 401);
    await http('get', '/tasks', {}, '', 401);
  });
});
