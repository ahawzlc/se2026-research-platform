import {
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

function normalizeHeldAt(value: unknown): unknown {
  return value === '' ? null : value;
}

/** 会议时间格式：yyyy-MM-dd HH:mm:ss（北京时间） */
export const MEETING_TIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/** 创建会议入参 */
export class CreateMeetingDto {
  @ApiProperty({ description: '所属项目 id（会议必须挂在项目下）' })
  @IsString()
  @IsNotEmpty({ message: 'projectId 不能为空' })
  projectId!: string;

  @ApiProperty({ description: '会议主题：1-200 个字符' })
  @IsString()
  @IsNotEmpty({ message: '会议主题不能为空' })
  @MaxLength(200, { message: '会议主题最长 200 个字符' })
  title!: string;

  @ApiPropertyOptional({
    description: '召开时间 yyyy-MM-dd HH:mm:ss（北京时间）',
    example: '2026-11-10 14:30:00',
  })
  @IsOptional()
  @Matches(MEETING_TIME_PATTERN, {
    message: 'heldAt 需为 yyyy-MM-dd HH:mm:ss 格式',
  })
  heldAt?: string;

  @ApiPropertyOptional({ description: '地点或线上会议链接，最长 200 个字符' })
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '地点最长 200 个字符' })
  location?: string;

  @ApiPropertyOptional({ description: '会议记录正文，最长 20000 个字符' })
  @IsOptional()
  @IsString()
  @MaxLength(20000, { message: '会议记录最长 20000 个字符' })
  content?: string;

  @ApiPropertyOptional({
    description: '参会人 userId 列表（必须是本课题组成员，最多 50 人）',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  attendeeIds?: string[];
}

/** 更新会议入参；全部可选，未传字段保持不变 */
export class UpdateMeetingDto {
  @ApiPropertyOptional({ description: '会议主题' })
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: '会议主题不能为空' })
  @MaxLength(200, { message: '会议主题最长 200 个字符' })
  title?: string;

  @ApiPropertyOptional({
    description: '召开时间 yyyy-MM-dd HH:mm:ss（北京时间）；传空字符串表示清空',
    nullable: true,
  })
  @Transform(({ value }) => normalizeHeldAt(value))
  @IsOptional()
  @Matches(MEETING_TIME_PATTERN, {
    message: 'heldAt 需为 yyyy-MM-dd HH:mm:ss 格式',
  })
  heldAt?: string | null;

  @ApiPropertyOptional({
    description: '地点；传空字符串表示清空',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '地点最长 200 个字符' })
  location?: string;

  @ApiPropertyOptional({
    description: '会议记录正文；传空字符串表示清空',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20000, { message: '会议记录最长 20000 个字符' })
  content?: string;

  @ApiPropertyOptional({
    description: '参会人 userId 列表；传空数组表示清空全部参会人',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  attendeeIds?: string[];
}

/**
 * 人工填写 / 编辑会议纪要入参（卡 M-1+，线③）。
 *
 * 纪要是自由文本（Markdown 风格），后端不解析校验格式——
 * 人可编辑的字段就该让人随便写；结构化解析只用于「待办转任务」时。
 */
export class SaveMinutesDto {
  @ApiProperty({ description: '纪要正文（Markdown；最长 20000 个字符）' })
  @IsString()
  @MaxLength(20000, { message: '纪要最长 20000 个字符' })
  minutes!: string;
}

/**
 * 上传会议材料入参（卡 M-1+，线③）。
 *
 * fileId 指向已通过统一上传接口落库的 file.id——
 * 会议材料走与其他附件完全一样的上传流程，不另开一条路。
 */
export class UploadMeetingMaterialDto {
  @ApiProperty({ description: '已上传文件的 id（file.id）' })
  @IsString()
  @IsNotEmpty({ message: 'fileId 不能为空' })
  @MaxLength(20, { message: 'fileId 最长 20 个字符' })
  @Matches(/^\d+$/, { message: 'fileId 非法' })
  fileId!: string;
}
