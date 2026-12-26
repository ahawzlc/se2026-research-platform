import type { ComposeOption } from 'echarts/core'
import type { BarSeriesOption, LineSeriesOption, RadarSeriesOption } from 'echarts/charts'
import type {
  DataZoomComponentOption,
  GridComponentOption,
  RadarComponentOption,
  TooltipComponentOption
} from 'echarts/components'
import type { ParticipationMember, ParticipationSummary } from '@/api/stats'

export type ParticipationOption = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | RadarSeriesOption
  | DataZoomComponentOption
  | GridComponentOption
  | RadarComponentOption
  | TooltipComponentOption
>

/*
 * 玻璃画布配色：canvas 不认 CSS 变量，这里取 --gx-* 令牌的字面值。
 * 只用玻璃色板（钴蓝 / 靛紫 / 青）、墨色三级与发丝线，不引入其他色值。
 */
const COBALT = '#2563eb'
const INDIGO = '#4f46e5'
const TEAL = '#2dd4bf'
const INK = '#141a3a'
const INK_2 = '#3d4568'
const INK_3 = '#4f5a82'
const HAIRLINE = 'rgba(95, 106, 142, 0.14)'

/** 玻璃气泡提示：白玻璃底、无边框、圆角 */
function glassTooltip(trigger: 'item' | 'axis'): TooltipComponentOption {
  return {
    trigger,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderColor: 'transparent',
    borderWidth: 1,
    borderRadius: 12,
    padding: [8, 12],
    textStyle: { color: INK, fontSize: 12 },
    extraCssText:
      'backdrop-filter: blur(10px) saturate(160%); box-shadow: 0 10px 26px -14px rgba(30, 41, 92, 0.4);'
  }
}

/** 滑块的玻璃外观（成员过多 / 周数过多时出现） */
const SLIDER_SKIN = {
  borderColor: 'transparent',
  fillerColor: 'rgba(37, 99, 235, 0.10)',
  dataBackground: {
    lineStyle: { color: 'rgba(95, 106, 142, 0.24)' },
    areaStyle: { color: 'rgba(95, 106, 142, 0.10)' }
  },
  selectedDataBackground: {
    lineStyle: { color: INDIGO },
    areaStyle: { color: 'rgba(79, 70, 229, 0.12)' }
  },
  handleStyle: { color: 'rgba(255, 255, 255, 0.9)' },
  moveHandleStyle: { color: 'rgba(154, 162, 194, 0.6)' },
  textStyle: { color: INK_3 }
} as const

function sliderZoomY(endValue: number, startValue = 0): DataZoomComponentOption {
  return { type: 'slider', yAxisIndex: 0, startValue, endValue, ...SLIDER_SKIN }
}

function sliderZoomX(startValue: number, endValue: number): DataZoomComponentOption {
  return { type: 'slider', xAxisIndex: 0, startValue, endValue, ...SLIDER_SKIN }
}

export function radarOption(
  dimensions: ParticipationSummary['dimensions'],
  member: ParticipationMember
): ParticipationOption {
  return {
    color: [INDIGO],
    tooltip: glassTooltip('item'),
    radar: {
      indicator: dimensions.map(({ label }) => ({ name: label, max: 100 })),
      radius: '61%',
      splitNumber: 4,
      axisName: { color: INK_2 },
      axisLine: { lineStyle: { color: HAIRLINE } },
      splitLine: { lineStyle: { color: HAIRLINE } },
      splitArea: { areaStyle: { color: ['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.5)'] } }
    },
    series: [
      {
        id: 'member-profile',
        type: 'radar',
        symbolSize: 5,
        data: [
          {
            name: member.nickname,
            value: dimensions.map(
              ({ key }) =>
                Math.round(
                  (member.dimensions.find((dimension) => dimension.key === key)?.normalized ?? 0) *
                    1000
                ) / 10
            )
          }
        ],
        areaStyle: { opacity: 0.15 },
        lineStyle: { width: 2 }
      }
    ]
  }
}

export function distributionOption(members: ParticipationMember[]): ParticipationOption {
  return {
    color: [COBALT],
    grid: { top: 12, bottom: 8, left: 8, right: members.length > 10 ? 38 : 16, containLabel: true },
    tooltip: glassTooltip('item'),
    xAxis: {
      type: 'value',
      min: 0,
      max: 100,
      axisLabel: { color: INK_3 },
      splitLine: { lineStyle: { color: HAIRLINE } }
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: members.map(({ nickname }) => nickname),
      axisLabel: { width: 80, overflow: 'truncate', color: INK_2 },
      axisLine: { lineStyle: { color: HAIRLINE } }
    },
    dataZoom: members.length > 10 ? [sliderZoomY(9)] : [],
    series: [
      {
        id: 'member-distribution',
        name: '综合参与指数',
        type: 'bar',
        barMaxWidth: 24,
        showBackground: true,
        backgroundStyle: { color: 'rgba(95, 106, 142, 0.10)', borderRadius: 5 },
        itemStyle: { borderRadius: [0, 5, 5, 0] },
        cursor: 'pointer',
        data: members.map(({ index }) => (index === null ? null : Math.round(index * 1000) / 10))
      }
    ]
  }
}

export function weeklyOption(weekly: ParticipationSummary['weekly']): ParticipationOption {
  return {
    color: [TEAL],
    grid: {
      top: 30,
      bottom: weekly.length > 16 ? 48 : 24,
      left: 56,
      right: 16,
      containLabel: true
    },
    tooltip: glassTooltip('axis'),
    xAxis: {
      type: 'category',
      data: weekly.map(({ weekStart }) => weekStart),
      axisLabel: { color: INK_3 },
      axisLine: { lineStyle: { color: HAIRLINE } },
      axisTick: { lineStyle: { color: HAIRLINE } }
    },
    yAxis: {
      type: 'value',
      name: '有效行为（条）',
      minInterval: 1,
      nameTextStyle: { color: INK_3 },
      axisLabel: { color: INK_3 },
      splitLine: { lineStyle: { color: HAIRLINE } }
    },
    dataZoom: weekly.length > 16 ? [sliderZoomX(weekly.length - 16, weekly.length - 1)] : [],
    series: [
      {
        id: 'weekly-activity',
        name: '有效行为',
        type: 'line',
        symbol: 'circle',
        symbolSize: 8,
        cursor: 'pointer',
        lineStyle: { width: 2.5 },
        areaStyle: { opacity: 0.12 },
        data: weekly.map(({ count }) => count)
      }
    ]
  }
}
