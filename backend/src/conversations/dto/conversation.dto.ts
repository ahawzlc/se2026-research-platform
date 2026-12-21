import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * 可被消息引用的对象类型（Issue #70 C-2）。
 *
 * 一条消息可引用多个对象——落在 `message.refs` JSON 列里（卡 A-1 冻结版）。
 * 冻结版的 JSON 结构是 `[{"type":"project|achievement|literature|task","id":"…"}]`，
 * 多态引用不建外键。task 为 Issue #127 增补（仍在同一个 JSON 列里，零表结构改动）。
 */
export const MESSAGE_REF_TYPES = [
  'project',
  'achievement',
  'literature',
  'task',
] as const;
export type MessageRefType = (typeof MESSAGE_REF_TYPES)[number];

/**
 * 单个引用目标（发消息时传入）。
 *
 * 只带 type + id——标题由后端查出来补全，前端不用自己填（也不该填）。
 */
export class MessageRefInputDto {
  @ApiProperty({
    description: '引用对象类型：project / achievement / literature / task',
    enum: MESSAGE_REF_TYPES,
  })
  @IsIn(MESSAGE_REF_TYPES, { message: 'refs[].type 取值非法' })
  type!: MessageRefType;

  @ApiProperty({ description: '引用对象 id' })
  @IsString()
  @IsNotEmpty({ message: 'refs[].id 不能为空' })
  @MaxLength(20, { message: 'refs[].id 最长 20 个字符' })
  @Matches(/^\d+$/, { message: 'refs[].id 非法' })
  id!: string;
}

/** 创建/获取项目讨论区入参 */
export class CreateGroupConversationDto {
  @ApiProperty({ description: '项目 id（一个项目一个讨论区）' })
  @IsString()
  @IsNotEmpty({ message: 'projectId 不能为空' })
  projectId!: string;
}

/**
 * 创建/获取会议讨论区入参（线③ 卡 F-1）。
 *
 * 会话类型用 G-0 定稿的 `meeting`，refType/refId 指向会议；
 * 表结构不因本卡改动。
 */
export class CreateMeetingConversationDto {
  @ApiProperty({ description: '会议 id' })
  @IsString()
  @IsNotEmpty({ message: 'meetingId 不能为空' })
  meetingId!: string;
}

/** 创建/获取私信会话入参 */
export class CreatePrivateConversationDto {
  @ApiProperty({ description: '对方 userId' })
  @IsString()
  @IsNotEmpty({ message: 'peerUserId 不能为空' })
  peerUserId!: string;
}

/**
 * 按 UID 打开/创建私信会话入参（线③ 卡 E-3）。
 *
 * 好友页点「发私信」时，前端手里只有对方的 UID，故提供按 UID 的入口，
 * 服务层先解析 UID 再走既有的 private 会话流程。
 *
 * 注：返回的会话信息里带 `id`（内部主键），这是正常的——
 * 「不暴露 id」指的是**入口参数**只认 UID，不提供「按 id 打开会话」的公开接口
 * （评审意见 C2③）。
 */
export class OpenPrivateConversationByUidDto {
  @ApiProperty({ description: '对方 UID，形如 U0000000123（大小写均可）' })
  @IsString()
  @IsNotEmpty({ message: 'uid 不能为空' })
  @MaxLength(20, { message: 'uid 最长 20 个字符' })
  @Matches(/^[Uu]\d{10}$/, {
    message: 'UID 格式不正确（应为 U 开头 + 10 位数字）',
  })
  uid!: string;
}

/**
 * 发消息入参。
 *
 * 附件（线③ 收尾，文件消息）：
 *   - 带 `fileId` 时消息类型为 `file`，附件本体落在 `file` 表，
 *     `content` 存一句说明（如「会议纪要」），**仍为必填**；
 *   - 不带 `fileId` 时为普通文本消息；
 *   - `content` 为空 → 400（无论带不带 `fileId`）。
 *
 * 说明：发附件**必须写一句说明**，前端「发送」按钮在正文为空时就是禁用的，
 * 后端也强制校验，避免出现一个没有任何文字、只有附件的挂空消息。
 *
 * `fileId` 只能引用**自己**上传的附件，避免把别人的文件挂到自己的消息上。
 */
export class SendMessageDto {
  @ApiProperty({ description: '消息正文：1-2000 个字符' })
  @IsString()
  @IsNotEmpty({ message: '消息内容不能为空' })
  @MaxLength(2000, { message: '消息最长 2000 个字符' })
  content!: string;

  @ApiPropertyOptional({
    description: '附件 id（file.id）；带上后消息类型为 file',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'fileId 不能为空' })
  @MaxLength(20, { message: 'fileId 最长 20 个字符' })
  @Matches(/^\d+$/, { message: 'fileId 非法' })
  fileId?: string;

  /**
   * 引用的平台内对象列表（Issue #70 C-2）。
   *
   * 落在 `message.refs` JSON 列（卡 A-1 冻结版）：`[{"type":"…","id":"…"}]`。
   * 冻结版本来就是「引用卡片数组」语义——一条消息可以引用多个对象。
   * 后端会逐个校验目标存在且当前用户可见。
   */
  @ApiPropertyOptional({
    description: '引用对象列表（最多 10 个）；每项为 { type, id }',
    type: [MessageRefInputDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, { message: '一条消息最多引用 10 个对象' })
  @ValidateNested({ each: true })
  @Type(() => MessageRefInputDto)
  refs?: MessageRefInputDto[];
}

/** 拉取消息查询参数 */
export class ListMessagesQueryDto {
  @ApiPropertyOptional({ description: '最多返回条数，1-200', default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit 需为整数' })
  @Min(1, { message: 'limit 最小为 1' })
  @Max(200, { message: 'limit 最大为 200' })
  limit?: number;
}
