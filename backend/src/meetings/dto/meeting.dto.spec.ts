import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UpdateMeetingDto } from './meeting.dto';

describe('UpdateMeetingDto', () => {
  it('将 heldAt 空字符串规范化为 null，从而允许清空召开时间', () => {
    const dto = plainToInstance(UpdateMeetingDto, { heldAt: '' });

    expect(dto.heldAt).toBeNull();
    expect(validateSync(dto)).toEqual([]);
  });
});
