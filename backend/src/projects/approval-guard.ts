import { BizException } from '../common/result';

/**
 * 项目级写入拦截（卡 A-2）。
 *
 * 立项审批未完成（pending 待审批 / rejected 已驳回）的项目不能向下建任务与里程碑，
 * 这是「通过后方可推进任务与里程碑」卡面要求的落点。审批通过（approved）与从未走审批
 * （none，存量项目）都不受影响——存量行为完全不变。
 *
 * 只拦「新建」：既有任务 / 里程碑的编辑与状态流转不受立项审批约束（卡面只要求拦新建）。
 *
 * 取 403 而不是 409：这不是并发冲突，而是「项目还没获得推进资格」的权限类拒绝，
 * 文案里给出路（等审批通过 / 查驳回理由重提）。
 */
export function assertProjectNotBlocked(
  project: { approvalStatus: string },
  noun: string,
): void {
  if (project.approvalStatus === 'pending') {
    throw BizException.forbidden(`项目正在审批中，审批通过后才能新建${noun}`);
  }
  if (project.approvalStatus === 'rejected') {
    throw BizException.forbidden(
      `项目审批未通过，暂不能新建${noun}；可查看驳回理由并修改后重提审批`,
    );
  }
}
