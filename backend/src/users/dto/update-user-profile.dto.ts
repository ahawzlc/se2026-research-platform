import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  BIO_MAX_LENGTH,
  PROFILE_PORTRAIT_VISIBILITIES,
  PROFILE_SECTION_TOGGLE_VALUES,
  PROFILE_VISIBILITIES,
  type ProfilePortraitVisibility,
  type ProfileSectionToggle,
} from '../user.constants';

/**
 * 更新个人主页资料（线③ 卡 E-3）。
 *
 * 与卡 A-补1 的 UpdateProfileDto 分工：
 *   - A-补1（auth 模块）：改 nickname / email，历史接口，保留不动；
 *   - 本 DTO（users 模块）：改 nickname / avatar / bio / profileVisibility，
 *     是个人主页的正式设置入口。
 *
 * 字段全部可选，但至少要传一个（服务层校验）。
 */
export class UpdateUserProfileDto {
  @ApiPropertyOptional({ description: '昵称：1-50 个字符' })
  @IsOptional()
  @IsString()
  // 不能为空串：早期版本只校验长度，传纯空格会落库成 ""（评审意见 D1）
  @IsNotEmpty({ message: '昵称不能为空' })
  @MaxLength(50, { message: '昵称最长 50 个字符' })
  nickname?: string;

  @ApiPropertyOptional({
    description:
      '头像地址：只能是本站文件上传接口（/api/v1/files/...）返回的地址；留空表示用昵称首字母生成默认头像',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: '头像地址最长 255 个字符' })
  avatar?: string;

  @ApiPropertyOptional({
    description: `个人简介，最多 ${BIO_MAX_LENGTH} 个字符`,
  })
  @IsOptional()
  @IsString()
  @MaxLength(BIO_MAX_LENGTH, {
    message: `简介最长 ${BIO_MAX_LENGTH} 个字符`,
  })
  bio?: string;

  @ApiPropertyOptional({
    description:
      '主页可见范围：public 所有人可见 / friends 仅好友可见 / private 仅自己可见',
    enum: PROFILE_VISIBILITIES,
  })
  @IsOptional()
  @IsIn(PROFILE_VISIBILITIES, {
    message: `可见范围必须是 ${PROFILE_VISIBILITIES.join(' / ')} 之一`,
  })
  profileVisibility?: (typeof PROFILE_VISIBILITIES)[number];

  @ApiPropertyOptional({
    description: '个人主页「加入的课题组」板块展示开关：1 展示 / 0 仅本人可见',
    enum: PROFILE_SECTION_TOGGLE_VALUES,
  })
  @IsOptional()
  @Type(() => Number)
  @IsIn(PROFILE_SECTION_TOGGLE_VALUES, {
    message: 'profileShowTeams 只能是 0 或 1',
  })
  profileShowTeams?: ProfileSectionToggle;

  @ApiPropertyOptional({
    description: '个人主页「取得的成果」板块展示开关：1 展示 / 0 仅本人可见',
    enum: PROFILE_SECTION_TOGGLE_VALUES,
  })
  @IsOptional()
  @Type(() => Number)
  @IsIn(PROFILE_SECTION_TOGGLE_VALUES, {
    message: 'profileShowAchievements 只能是 0 或 1',
  })
  profileShowAchievements?: ProfileSectionToggle;

  @ApiPropertyOptional({
    description: '个人主页「参与足迹」板块展示开关：1 展示 / 0 仅本人可见',
    enum: PROFILE_SECTION_TOGGLE_VALUES,
  })
  @IsOptional()
  @Type(() => Number)
  @IsIn(PROFILE_SECTION_TOGGLE_VALUES, {
    message: 'profileShowStats 只能是 0 或 1',
  })
  profileShowStats?: ProfileSectionToggle;

  @ApiPropertyOptional({
    description:
      '个人画像可见度：full 完全可见 / coarse 仅粗粒度 / hidden 不可见（仅约束他人视角，本人始终可见全量）',
    enum: PROFILE_PORTRAIT_VISIBILITIES,
  })
  @IsOptional()
  @IsIn(PROFILE_PORTRAIT_VISIBILITIES, {
    message: `画像可见度必须是 ${PROFILE_PORTRAIT_VISIBILITIES.join(' / ')} 之一`,
  })
  profilePortraitVisibility?: ProfilePortraitVisibility;
}
