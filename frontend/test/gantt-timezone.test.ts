import * as echarts from 'echarts'
import { vi } from 'vitest'

const DAY_MS = 24 * 60 * 60 * 1000
const utcDate = (value: number) => new Date(value).toISOString().slice(0, 10)
const utcTime = (value: string) => Date.parse(`${value}T00:00:00.000Z`)

describe('甘特图真实 ECharts 时区刻度', () => {
  it('东八区跨年刻度与里程碑柱端点按 UTC 日期完全对齐', () => {
    const previousTimezone = process.env.TZ
    process.env.TZ = 'Asia/Shanghai'

    const start = utcTime('2026-12-20')
    const end = utcTime('2027-01-05')
    const canvasGetContext = HTMLCanvasElement.prototype.getContext
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ({
        measureText: (text: string) => ({ width: text.length * 7 })
      })) as typeof HTMLCanvasElement.prototype.getContext
    )
    const chart = echarts.init(null, null, {
      renderer: 'svg',
      ssr: true,
      width: 1200,
      height: 420
    })

    try {
      chart.setOption({
        useUTC: true,
        animation: false,
        grid: { left: 280, right: 32, top: 32, bottom: 48 },
        xAxis: {
          type: 'time',
          min: start,
          max: end,
          interval: DAY_MS,
          axisLabel: { formatter: (value: number) => utcDate(value) }
        },
        yAxis: { type: 'category', data: ['m1'], inverse: true },
        series: [{ type: 'line', data: [[start, 0], [end, 0]], showSymbol: false }]
      })

      const ticks = chart.getModel().getComponent('xAxis').axis.scale.getTicks()
      const tickDates = ticks.map((tick) => utcDate(tick.value))
      const lastTickIndex = tickDates.indexOf('2027-01-05')
      const endPixel = chart.convertToPixel({ xAxisIndex: 0 }, end) as number
      const tickPixel = chart.convertToPixel({ xAxisIndex: 0 }, ticks[lastTickIndex]?.value) as number

      expect(tickDates).toContain('2026-12-29')
      expect(lastTickIndex).toBeGreaterThanOrEqual(0)
      expect(endPixel - tickPixel).toBe(0)
    } finally {
      chart.dispose()
      vi.restoreAllMocks()
      if (previousTimezone === undefined) delete process.env.TZ
      else process.env.TZ = previousTimezone
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
        configurable: true,
        writable: true,
        value: canvasGetContext
      })
    }
  })
})
