/**
 * 设计语言样本墙的数据（实验用，仅开发态可见）。
 * 每个方向只描述「长什么样、靠什么认出来、有什么风险」，用同一块界面内容渲染，方便横向比较。
 * operate = 作为日常操作界面的适配度（1–5），effort = 落地成本（1 最低，5 最高）。
 */

export type TileFamily =
  '文书与档案' | '仪器与度量' | '屏幕传统' | '平面设计传统' | '材料与空间' | '当下流行'

export interface Tile {
  id: string
  name: string
  family: TileFamily
  line: string
  signature: string
  risk: string
  operate: number
  effort: number
  mods: string[]
  vars: Record<string, string>
}

const SANS =
  "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
const SONG = "'LP Serif', 'Songti SC', 'STSong', 'SimSun', serif"
const SONG_TEXT = "'Songti SC', 'STSong', 'SimSun', serif"
const KAI = "'Kaiti SC', 'STKaiti', 'KaiTi', serif"
const MONO = "'LP Mono', 'SF Mono', Menlo, Consolas, monospace"
const HELV = "'Helvetica Neue', Helvetica, 'PingFang SC', 'Microsoft YaHei', sans-serif"

/** 生成一套基础变量；第三个色 c3 只有少数方向用到 */
function base(v: Record<string, string>): Record<string, string> {
  return { '--c3': v['--accent2'] ?? '#888', ...v }
}

export const TILES: Tile[] = [
  {
    id: 'report',
    name: '检验报告',
    family: '文书与档案',
    line: '把界面做成一份严谨的检测文书：三线表、编号、朱印、免责小字。',
    signature: '三线表 + 试纸 + 朱印',
    risk: '文书感偏冷；红色只能留给「标记」，不能当装饰乱用。',
    operate: 4,
    effort: 3,
    mods: ['rule', 'ticks'],
    vars: base({
      '--bg': '#ffffff',
      '--surface': '#ffffff',
      '--ink': '#14243a',
      '--ink2': '#5f7188',
      '--line': '#cfd8e1',
      '--accent': '#d0341f',
      '--accent2': '#2a66b8',
      '--c3': '#2f8f57',
      '--r': '0px',
      '--rc': '2px',
      '--fd': SONG,
      '--fm': MONO
    })
  },
  {
    id: 'notebook',
    name: '实验记录本',
    family: '文书与档案',
    line: '方格纸、蓝黑墨水、楷体批注、贴上去的打印件和荧光笔标记。',
    signature: '方格纸 + 手写批注 + 胶带贴片',
    risk: '暖纸加手写体是 AI 生成界面的高发审美；数据一密就显乱。',
    operate: 3,
    effort: 3,
    mods: ['grid-warm', 'tape'],
    vars: base({
      '--bg': '#f5efe3',
      '--surface': '#fbf7ee',
      '--ink': '#1f2d4a',
      '--ink2': '#6b6a5e',
      '--line': '#d9cfb8',
      '--accent': '#e0b422',
      '--accent2': '#c0392b',
      '--r': '3px',
      '--rc': '3px',
      '--fd': KAI,
      '--fm': MONO
    })
  },
  {
    id: 'redhead',
    name: '红头文件',
    family: '文书与档案',
    line: '仿宋正文、红色版头、方正的版式和一枚公章。',
    signature: '红色版头 + 仿宋正文 + 公章',
    risk: '对学生用户过于严肃，容易显得官僚。',
    operate: 2,
    effort: 3,
    mods: ['rule', 'redline'],
    vars: base({
      '--bg': '#ffffff',
      '--surface': '#ffffff',
      '--ink': '#111111',
      '--ink2': '#555555',
      '--line': '#9a9a9a',
      '--accent': '#d0021b',
      '--accent2': '#d0021b',
      '--r': '0px',
      '--rc': '0px',
      '--fd': SONG_TEXT,
      '--fm': MONO
    })
  },
  {
    id: 'standard',
    name: '国标手册',
    family: '文书与档案',
    line: '像一份技术标准：条款编号、图题表题、细边框的表格、唯一的蓝色链接。',
    signature: '条款编号 + 图题表题',
    risk: '视觉平淡，全靠排版功力撑。',
    operate: 4,
    effort: 2,
    mods: ['boxed'],
    vars: base({
      '--bg': '#fafaf7',
      '--surface': '#ffffff',
      '--ink': '#000000',
      '--ink2': '#444444',
      '--line': '#b8b8b8',
      '--accent': '#0b57d0',
      '--accent2': '#0b57d0',
      '--r': '0px',
      '--rc': '0px',
      '--fd': SANS,
      '--fm': MONO
    })
  },
  {
    id: 'archive',
    name: '档案卡片',
    family: '文书与档案',
    line: '深绿台面上摊开的牛皮卡片，打字机编号、索引标签和日期戳。',
    signature: '索引卡片 + 打字机编号 + 日期戳',
    risk: '拟物过多会牺牲可用性，卡片之间缺少层级。',
    operate: 2,
    effort: 4,
    mods: ['offset-sm'],
    vars: base({
      '--bg': '#22382c',
      '--on-bg': '#ead9b8',
      '--on-bg2': '#b7c4b0',
      '--surface': '#ead9b8',
      '--ink': '#2b2118',
      '--ink2': '#7a6a55',
      '--line': '#cdbb95',
      '--accent': '#b3261e',
      '--accent2': '#1f4d8c',
      '--r': '3px',
      '--rc': '2px',
      '--fd': MONO,
      '--fm': MONO
    })
  },
  {
    id: 'recorder',
    name: '记录仪纸',
    family: '仪器与度量',
    line: '滚筒记录仪上的浅绿格纸，几支颜色的笔画出时间上的迹线。',
    signature: '格纸 + 多色笔迹',
    risk: '几乎没有「面」，缺少承载层级的容器。',
    operate: 2,
    effort: 3,
    mods: ['grid-cool', 'traces'],
    vars: base({
      '--bg': '#f4f8f4',
      '--surface': '#ffffff',
      '--ink': '#111111',
      '--ink2': '#5f6b66',
      '--line': '#cfe3d2',
      '--accent': '#d0341f',
      '--accent2': '#2a66b8',
      '--c3': '#2f8f57',
      '--r': '0px',
      '--rc': '0px',
      '--fd': SANS,
      '--fm': MONO
    })
  },
  {
    id: 'vernier',
    name: '刻度游标',
    family: '仪器与度量',
    line: '冷灰底、发丝刻度、一个信号橙，数字用窄体大字。',
    signature: '发丝刻度 + 窄体数字',
    risk: '偏冷，像工业仪表，缺一点人味。',
    operate: 5,
    effort: 2,
    mods: ['ticks', 'crisp'],
    vars: base({
      '--bg': '#f2f3f5',
      '--surface': '#ffffff',
      '--ink': '#111111',
      '--ink2': '#6b7280',
      '--line': '#d9dce1',
      '--accent': '#ff5a1f',
      '--accent2': '#111111',
      '--r': '2px',
      '--rc': '2px',
      '--fd': HELV,
      '--fm': MONO
    })
  },
  {
    id: 'metro',
    name: '地铁线路图',
    family: '仪器与度量',
    line: '项目是线路，任务是站点，会议是换乘站；粗色线、白描边圆点。',
    signature: '粗色线 + 站点圆点',
    risk: '颜色一多就无法再承载状态语义。',
    operate: 3,
    effort: 4,
    mods: ['metro'],
    vars: base({
      '--bg': '#ffffff',
      '--surface': '#ffffff',
      '--ink': '#000000',
      '--ink2': '#5c6b7a',
      '--line': '#e3e8ee',
      '--accent': '#c23a30',
      '--accent2': '#006a98',
      '--c3': '#009b62',
      '--r': '10px',
      '--rc': '999px',
      '--fd': HELV,
      '--fm': MONO
    })
  },
  {
    id: 'splitflap',
    name: '机场信息板',
    family: '仪器与度量',
    line: '深色底上的翻牌字，琥珀色高亮，逐字翻动。',
    signature: '逐字翻牌',
    risk: '大面积浅字深底阅读疲劳，动效成本高。',
    operate: 2,
    effort: 5,
    mods: ['flap'],
    vars: base({
      '--bg': '#16181d',
      '--surface': '#1f2229',
      '--ink': '#f2efe6',
      '--ink2': '#9a9da6',
      '--line': '#33363e',
      '--accent': '#ffb000',
      '--accent2': '#4cc2ff',
      '--r': '4px',
      '--rc': '2px',
      '--fd': MONO,
      '--fm': MONO
    })
  },
  {
    id: 'terminal',
    name: '终端与 IDE',
    family: '屏幕传统',
    line: '等宽字体、语法高亮色、状态栏和提示符，计算机专业学生每天在读的语言。',
    signature: '等宽 + 语法高亮色',
    risk: '对非计算机专业不友好；密度过高。',
    operate: 2,
    effort: 3,
    mods: ['prompt'],
    vars: base({
      '--bg': '#0f1115',
      '--surface': '#161a22',
      '--ink': '#e6edf3',
      '--ink2': '#8b949e',
      '--line': '#30363d',
      '--accent': '#7ee787',
      '--accent2': '#79c0ff',
      '--c3': '#ffa657',
      '--r': '6px',
      '--rc': '4px',
      '--fd': MONO,
      '--fm': MONO
    })
  },
  {
    id: 'review',
    name: '审阅与差异',
    family: '屏幕传统',
    line: '绿红差异底色、线程化的评审意见、蓝色的「审查通过」。',
    signature: '差异底色 + 评审线程',
    risk: '暗示「审查与评价」，和产品「不作评价」的口径相冲，只适合审批。',
    operate: 3,
    effort: 3,
    mods: ['shadow-soft', 'diff'],
    vars: base({
      '--bg': '#f6f8fa',
      '--surface': '#ffffff',
      '--ink': '#1f2328',
      '--ink2': '#656d76',
      '--line': '#d0d7de',
      '--accent': '#0969da',
      '--accent2': '#1a7f37',
      '--c3': '#cf222e',
      '--r': '6px',
      '--rc': '999px',
      '--fd': SANS,
      '--fm': MONO
    })
  },
  {
    id: 'journal',
    name: '学报排版',
    family: '平面设计传统',
    line: '宋体正文、大小标题层级分明、图注脚注一条线，黑加一点暗红。',
    signature: '宋体层级 + 脚注线',
    risk: '双栏在应用界面行不通，只能借字体层级。',
    operate: 3,
    effort: 3,
    mods: ['rule', 'lines'],
    vars: base({
      '--bg': '#ffffff',
      '--surface': '#ffffff',
      '--ink': '#000000',
      '--ink2': '#555555',
      '--line': '#c8c8c8',
      '--accent': '#8b1a1a',
      '--accent2': '#8b1a1a',
      '--r': '0px',
      '--rc': '0px',
      '--fd': SONG_TEXT,
      '--fm': MONO
    })
  },
  {
    id: 'swiss',
    name: '瑞士网格',
    family: '平面设计传统',
    line: '严格网格、超大 grotesque 数字、黑与白加一点红。',
    signature: '严格网格 + 超大数字',
    risk: '中性，没有科研气质；红色的含义要重新定义。',
    operate: 5,
    effort: 2,
    mods: ['rule', 'gridlines'],
    vars: base({
      '--bg': '#ffffff',
      '--surface': '#ffffff',
      '--ink': '#000000',
      '--ink2': '#555555',
      '--line': '#000000',
      '--accent': '#e30613',
      '--accent2': '#000000',
      '--r': '0px',
      '--rc': '0px',
      '--fd': HELV,
      '--fm': HELV
    })
  },
  {
    id: 'bauhaus',
    name: '包豪斯几何',
    family: '平面设计传统',
    line: '米白底上的红黄蓝几何形，圆、方、三角直接当状态标记。',
    signature: '几何形状态标记',
    risk: '装饰性强，状态语义要小心设计。',
    operate: 3,
    effort: 3,
    mods: ['shapes'],
    vars: base({
      '--bg': '#f3efe6',
      '--surface': '#ffffff',
      '--ink': '#141414',
      '--ink2': '#5a564e',
      '--line': '#141414',
      '--accent': '#e5533c',
      '--accent2': '#2f58a8',
      '--c3': '#f2b632',
      '--r': '0px',
      '--rc': '999px',
      '--fd': SANS,
      '--fm': SANS
    })
  },
  {
    id: 'contour',
    name: '等高线地图',
    family: '平面设计传统',
    line: '等高线、图例框、经纬网；项目推进像地形，里程碑像山峰。',
    signature: '等高线 + 图例框',
    risk: '有认知成本，需要教用户读图例。',
    operate: 2,
    effort: 4,
    mods: ['contour'],
    vars: base({
      '--bg': '#f1ede2',
      '--surface': '#fbf9f3',
      '--ink': '#2a2622',
      '--ink2': '#6f675c',
      '--line': '#cdbfa8',
      '--accent': '#b5652a',
      '--accent2': '#2d6a8a',
      '--r': '2px',
      '--rc': '2px',
      '--fd': SONG_TEXT,
      '--fm': MONO
    })
  },
  {
    id: 'brick',
    name: '校园红砖',
    family: '材料与空间',
    line: '红砖、灰砖、水磨石和石灰墙，建筑切片式的重磅黑体。',
    signature: '砖与水磨石材质',
    risk: '材质在小尺寸控件上守不住，而且绑定了特定学校。',
    operate: 3,
    effort: 4,
    mods: ['brick'],
    vars: base({
      '--bg': '#efe9e2',
      '--surface': '#ffffff',
      '--ink': '#1c1b1a',
      '--ink2': '#6a655f',
      '--line': '#d6cec6',
      '--accent': '#9a4b3c',
      '--accent2': '#6f777b',
      '--r': '0px',
      '--rc': '0px',
      '--fd': SANS,
      '--fm': MONO
    })
  },
  {
    id: 'neobrutal',
    name: '新粗野主义',
    family: '当下流行',
    line: '黑描边、硬投影、饱和色块和很粗的标题。',
    signature: '黑描边 + 硬投影',
    risk: '日常使用容易疲劳，不适合长时间阅读。',
    operate: 2,
    effort: 2,
    mods: ['border2', 'offset'],
    vars: base({
      '--bg': '#fffdf5',
      '--surface': '#ffffff',
      '--ink': '#000000',
      '--ink2': '#444444',
      '--line': '#000000',
      '--accent': '#ffd02f',
      '--accent2': '#ff4d6d',
      '--c3': '#3a86ff',
      '--r': '6px',
      '--rc': '6px',
      '--fd': SANS,
      '--fm': MONO
    })
  },
  {
    id: 'softui',
    name: '柔性拟态',
    family: '当下流行',
    line: '你给的 Stratify 参考所属的家族：粉蓝、浅色卡片、内阴影、胶囊标签。',
    signature: '浅色卡片 + 胶囊标签 + 内阴影',
    risk: '对比度偏低，是 AI 生产力产品的高发审美；表格与看板一密就糊。',
    operate: 3,
    effort: 3,
    mods: ['inset', 'pastel'],
    vars: base({
      '--bg': '#fdfdfd',
      '--surface': '#f4f7fc',
      '--ink': '#3b3e41',
      '--ink2': '#6b6f76',
      '--line': '#eef1f6',
      '--accent': '#87b3d2',
      '--accent2': '#547293',
      '--c3': '#b3d4eb',
      '--r': '20px',
      '--rc': '999px',
      '--fd': SANS,
      '--fm': SANS
    })
  },
  {
    id: 'glass',
    name: '玻璃磨砂',
    family: '当下流行',
    line: '彩色雾面背景上半透明的玻璃面板，发丝白边，紫色强调。',
    signature: '半透明面板 + 发丝白边',
    risk: '模糊滤镜吃性能，文字对比难保证，同样属于 AI 高发审美。',
    operate: 2,
    effort: 4,
    mods: ['mesh', 'glass'],
    vars: base({
      '--bg': '#eef1ff',
      '--surface': 'rgba(255,255,255,0.62)',
      '--ink': '#1d2340',
      '--ink2': '#5c6386',
      '--line': 'rgba(255,255,255,0.9)',
      '--accent': '#6d5efc',
      '--accent2': '#38bdf8',
      '--c3': '#f0abfc',
      '--r': '16px',
      '--rc': '999px',
      '--fd': SANS,
      '--fm': MONO
    })
  },
  {
    id: 'atlas',
    name: '深空星图',
    family: '材料与空间',
    line: '深蓝夜空、发丝线勾出的星点和连线、金色编号，像一张天体目录。',
    signature: '星点连线 + 金色编号',
    risk: '深色底对表格不友好，需要整套暗色主题。',
    operate: 2,
    effort: 4,
    mods: ['stars'],
    vars: base({
      '--bg': '#0b1026',
      '--surface': '#121936',
      '--ink': '#f1ecdc',
      '--ink2': '#a9b0cc',
      '--line': '#2a3256',
      '--accent': '#e8c98a',
      '--accent2': '#8fb8ff',
      '--r': '4px',
      '--rc': '2px',
      '--fd': SONG_TEXT,
      '--fm': MONO
    })
  }
]

export const TILE_FAMILIES: TileFamily[] = [
  '文书与档案',
  '仪器与度量',
  '屏幕传统',
  '平面设计传统',
  '材料与空间',
  '当下流行'
]
