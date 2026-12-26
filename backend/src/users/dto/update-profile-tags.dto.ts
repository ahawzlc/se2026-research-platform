import { ArrayMaxSize, IsArray, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { PROFILE_TAG_MAX } from '../user.constants';

/**
 * 保存个人画像展示标签（全量覆盖）。
 *
 * 语义是「覆盖」不是「追加」：传什么就展示什么，传空数组表示全部取消。
 * 这样前端勾选面板只需把最终集合发上来，不用自己算增删。
 */
export class UpdateProfileTagsDto {
  @ApiProperty({
    description: `要展示的研究方向标签（全量覆盖，最多 ${PROFILE_TAG_MAX} 个，每个最长 50 字符）`,
    type: [String],
    example: ['LLM', 'CSV', '知识图谱'],
  })
  @IsArray({ message: 'tags 必须是数组' })
  @ArrayMaxSize(PROFILE_TAG_MAX, {
    message: `最多展示 ${PROFILE_TAG_MAX} 个标签`,
  })
  @IsString({ each: true, message: '标签必须是字符串' })
  @MaxLength(50, { each: true, message: '单个标签最长 50 个字符' })
  tags!: string[];
}
