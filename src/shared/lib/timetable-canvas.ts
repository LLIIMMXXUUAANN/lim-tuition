// src/lib/timetable-canvas.ts
// Shared canvas drawing logic — compatible with both browser Canvas2D and @napi-rs/canvas.
import { TIME_SLOTS, DAYS, timeToMins, formatTime } from '@/lib/utils'

export const NAVY = '#0A1A2F'
export const SCALE = 2

export const PNG_PAD      = 24
export const PNG_LABEL_W  = 56
export const PNG_CELL_W   = 86
export const PNG_CELL_H   = 22
export const PNG_TITLE_H  = 32
export const PNG_LEGEND_H = 30
export const PNG_GAP      = 12
export const PNG_HEADER_H = 30
export const SCHEDULE_CELL_H = 28

export const PNG_W = PNG_PAD + PNG_LABEL_W + PNG_CELL_W * 7 + PNG_PAD
export const PNG_H = PNG_PAD + PNG_TITLE_H + PNG_LEGEND_H + PNG_GAP + PNG_HEADER_H + PNG_CELL_H * TIME_SLOTS.length + PNG_PAD

export const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export const LEGEND_ITEMS = [
  { color: '#4ade80', label: 'Preferred available', border: undefined as string | undefined },
  { color: '#fde047', label: 'Normal available', border: undefined as string | undefined },
  { color: '#f1f5f9', label: 'Unavailable', border: '#cbd5e1' as string | undefined },
]

export type SlotType = 'preferred' | 'normal'

export function cellKey(day: string, ts: string): string {
  return `${day}|${ts}`
}

export interface ScheduleStudent {
  name: string
  classSchedule: { day: string; start: string; end: string }[]
}

export function computeScheduleWindow(students: ScheduleStudent[]): {
  startMin: number
  endMin: number
  activeSlots: string[]
} {
  let minMin = Infinity, maxMin = -Infinity
  for (const s of students)
    for (const slot of s.classSchedule) {
      minMin = Math.min(minMin, timeToMins(slot.start))
      maxMin = Math.max(maxMin, timeToMins(slot.end))
    }
  if (minMin >= maxMin) return { startMin: 0, endMin: 0, activeSlots: [] }
  const startMin = Math.max(0, Math.floor((minMin - 30) / 30) * 30)
  const endMin   = Math.min(24 * 60, Math.ceil((maxMin + 30) / 30) * 30)
  const activeSlots: string[] = []
  for (let minute = startMin; minute < endMin; minute += 30) {
    activeSlots.push(minutesToTime(minute))
  }
  return { startMin, endMin, activeSlots }
}

function minutesToTime(minute: number): string {
  const hour = Math.floor(minute / 60) % 24
  return `${String(hour).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

// Keep the axis uncluttered: padding rows remain visible but only whole hours are labelled.
export function scheduleTimeLabels(startMin: number, endMin: number): { time: string; minute: number }[] {
  if (startMin >= endMin) return []
  const labels: { time: string; minute: number }[] = []
  for (let minute = startMin; minute <= endMin; minute += 30) {
    if (minute % 60 === 0) {
      labels.push({ time: minutesToTime(minute), minute })
    }
  }
  return labels
}

interface ScheduleRow {
  startMin: number
  endMin: number
  top: number
  height: number
  collapsed: boolean
}

interface ScheduleLayout {
  rows: ScheduleRow[]
  height: number
  labels: { time: string; top: number }[]
}

// Compress only interior gaps of at least two hours with no class on any day.
// Both renderers use these same coordinates, so occupied periods retain their scale.
export function computeScheduleLayout(students: ScheduleStudent[]): ScheduleLayout {
  const { startMin, endMin } = computeScheduleWindow(students)
  const classes = students.flatMap(student => student.classSchedule.map(slot => ({
    start: timeToMins(slot.start), end: timeToMins(slot.end),
  }))).sort((a, b) => a.start - b.start)
  const merged: { start: number; end: number }[] = []
  for (const slot of classes) {
    const previous = merged[merged.length - 1]
    if (previous && slot.start <= previous.end) previous.end = Math.max(previous.end, slot.end)
    else merged.push({ ...slot })
  }
  const gaps = merged.slice(1).flatMap((slot, index) => {
    const start = merged[index].end
    return slot.start - start >= 120 ? [{ start, end: slot.start }] : []
  })
  const rows: ScheduleRow[] = []
  let height = 0
  for (let minute = startMin; minute < endMin;) {
    const gap = gaps.find(gap => gap.start === minute)
    const nextGap = gaps.find(gap => gap.start > minute)
    const next = gap ? gap.end : Math.min(endMin, (Math.floor(minute / 30) + 1) * 30, nextGap?.start ?? endMin)
    const rowHeight = gap ? SCHEDULE_CELL_H : (next - minute) / 30 * SCHEDULE_CELL_H
    rows.push({ startMin: minute, endMin: next, top: height, height: rowHeight, collapsed: !!gap })
    height += rowHeight
    minute = next
  }
  const layout: ScheduleLayout = { rows, height, labels: [] }
  layout.labels = scheduleTimeLabels(startMin, endMin)
    .filter(({ minute }) => !rows.some(row => row.collapsed && minute > row.startMin && minute < row.endMin))
    .map(({ time, minute }) => ({ time, top: scheduleMinuteY(layout, minute) }))
  return layout
}

export function scheduleMinuteY(layout: ScheduleLayout, minute: number): number {
  const row = layout.rows.find(row => minute >= row.startMin && minute < row.endMin)
  if (!row) return minute <= (layout.rows[0]?.startMin ?? 0) ? 0 : layout.height
  return row.top + (minute - row.startMin) / (row.endMin - row.startMin) * row.height
}

export function scheduleCanvasHeight(students: ScheduleStudent[]): number {
  return PNG_PAD + PNG_TITLE_H + PNG_GAP + PNG_HEADER_H + computeScheduleLayout(students).height + PNG_PAD
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyCtx = any

export function drawSlotsToCtx(
  ctx: AnyCtx,
  grid: Map<string, SlotType>,
  bookedSet: Set<string>,
) {
  const gridX   = PNG_PAD + PNG_LABEL_W
  const headerY = PNG_PAD + PNG_TITLE_H + PNG_LEGEND_H + PNG_GAP
  const gridY   = headerY + PNG_HEADER_H

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, PNG_W, PNG_H)

  ctx.fillStyle = NAVY
  ctx.font = 'bold 16px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText('Weekly Availability', gridX, PNG_PAD + PNG_TITLE_H / 2)

  const swatchSize   = 13
  const swatchRadius = 4
  const legendMidY   = PNG_PAD + PNG_TITLE_H + PNG_LEGEND_H / 2
  ctx.font = '11px system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  let lx = gridX
  for (const item of LEGEND_ITEMS) {
    ctx.fillStyle = item.color
    ctx.beginPath()
    ctx.roundRect(lx, legendMidY - swatchSize / 2, swatchSize, swatchSize, swatchRadius)
    ctx.fill()
    if (item.border) {
      ctx.strokeStyle = item.border
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.roundRect(lx, legendMidY - swatchSize / 2, swatchSize, swatchSize, swatchRadius)
      ctx.stroke()
    }
    ctx.fillStyle = '#475569'
    ctx.textAlign = 'left'
    ctx.fillText(item.label, lx + swatchSize + 5, legendMidY)
    lx += swatchSize + 5 + ctx.measureText(item.label).width + 22
  }

  ctx.fillStyle = NAVY
  ctx.beginPath()
  ctx.roundRect(gridX, headerY, PNG_CELL_W * 7, PNG_HEADER_H, [6, 6, 0, 0])
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = 'bold 11px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  DAY_SHORT.forEach((d, i) => {
    ctx.fillText(d, gridX + i * PNG_CELL_W + PNG_CELL_W / 2, headerY + PNG_HEADER_H / 2)
  })

  const CELL_RADIUS = 6
  TIME_SLOTS.forEach((ts, row) => {
    const y = gridY + row * PNG_CELL_H
    if (row % 2 === 0) {
      ctx.fillStyle = '#f8fafc'
      ctx.fillRect(PNG_PAD, y, PNG_LABEL_W + PNG_CELL_W * 7, PNG_CELL_H)
    }
    if (ts.endsWith(':00')) {
      ctx.fillStyle = '#64748b'
      ctx.font = '11px system-ui, sans-serif'
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      ctx.fillText(ts, gridX - 6, y + PNG_CELL_H / 2)
    }
    DAYS.forEach((day, col) => {
      const x = gridX + col * PNG_CELL_W
      let fill = '#f1f5f9'
      if (!bookedSet.has(cellKey(day, ts))) {
        const t = grid.get(cellKey(day, ts))
        if (t === 'preferred') fill = '#4ade80'
        else if (t === 'normal') fill = '#fde047'
      }
      ctx.fillStyle = fill
      ctx.beginPath()
      ctx.roundRect(x + 1, y + 1, PNG_CELL_W - 2, PNG_CELL_H - 2, CELL_RADIUS)
      ctx.fill()
    })
  })
}

export function fmt12(time: string): string {
  const [h, m] = time.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')}`
}

export function downloadCanvas(canvas: HTMLCanvasElement, filename: string) {
  const link = document.createElement('a')
  link.download = filename
  link.href = canvas.toDataURL('image/png')
  link.click()
}

export function drawScheduleToCtx(ctx: AnyCtx, students: ScheduleStudent[]) {
  const layout = computeScheduleLayout(students)
  const SCH_H = scheduleCanvasHeight(students)

  const gridX      = PNG_PAD + PNG_LABEL_W
  const headerY    = PNG_PAD + PNG_TITLE_H + PNG_GAP
  const gridY      = headerY + PNG_HEADER_H
  const gridW      = PNG_CELL_W * 7
  const gridBottom = gridY + layout.height

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, PNG_W, SCH_H)

  ctx.fillStyle = NAVY
  ctx.font = 'bold 16px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText('Weekly Schedule', gridX, PNG_PAD + PNG_TITLE_H / 2)

  ctx.fillStyle = NAVY
  ctx.beginPath()
  ctx.roundRect(gridX, headerY, gridW, PNG_HEADER_H, [6, 6, 0, 0])
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = 'bold 11px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  DAY_SHORT.forEach((d, i) =>
    ctx.fillText(d, gridX + i * PNG_CELL_W + PNG_CELL_W / 2, headerY + PNG_HEADER_H / 2)
  )

  layout.rows.forEach((row, index) => {
    const y = gridY + row.top
    if (row.collapsed) {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(PNG_PAD, y, PNG_LABEL_W + gridW, row.height)
      ctx.save()
      ctx.strokeStyle = '#e2e8f0'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(gridX, y + row.height / 2)
      ctx.lineTo(gridX + gridW, y + row.height / 2)
      ctx.stroke()
      ctx.restore()
      ctx.save()
      ctx.fillStyle = '#94a3b8'
      ctx.font = '10px system-ui, sans-serif'
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      ctx.fillText('//', gridX - 6, y + row.height / 2)
      ctx.restore()
    } else if (index % 2 === 0) {
      ctx.fillStyle = '#f8fafc'
      ctx.fillRect(PNG_PAD, y, PNG_LABEL_W + gridW, row.height)
    }
  })

  ctx.fillStyle = '#94a3b8'
  ctx.font = '10px system-ui, sans-serif'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  for (const { time, top } of layout.labels) {
    const y = gridY + top
    ctx.fillText(formatTime(time), gridX - 6, Math.max(gridY + 7, Math.min(gridBottom - 7, y)))
  }

  ctx.strokeStyle = '#e2e8f0'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(gridX, gridY, gridW, layout.height, [0, 0, 6, 6])
  ctx.stroke()
  for (let i = 1; i < 7; i++) {
    const x = gridX + i * PNG_CELL_W
    ctx.beginPath()
    ctx.moveTo(x, gridY)
    ctx.lineTo(x, gridBottom)
    ctx.stroke()
  }

  for (const student of students) {
    for (const slot of student.classSchedule) {
      const dayIdx = DAYS.indexOf(slot.day as (typeof DAYS)[number])
      if (dayIdx === -1) continue
      const sMin = timeToMins(slot.start)
      const eMin = timeToMins(slot.end)
      const startY = scheduleMinuteY(layout, sMin)
      const endY = scheduleMinuteY(layout, eMin)
      const durationSlots = (eMin - sMin) / 30
      if (durationSlots <= 0) continue

      const x = gridX + dayIdx * PNG_CELL_W + 2
      const y = gridY + startY + 2
      const w = PNG_CELL_W - 4
      const h = Math.min(endY - startY - 4, gridBottom - y - 2)
      if (h <= 0) continue

      ctx.fillStyle = NAVY
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, 5)
      ctx.fill()

      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, w, h)
      ctx.clip()
      ctx.textAlign = 'center'

      if (durationSlots >= 2) {
        ctx.textBaseline = 'middle'
        ctx.fillStyle = '#ffffff'
        ctx.font = 'bold 11px system-ui, sans-serif'
        ctx.fillText(student.name, x + w / 2, y + h / 2 - 8)
        ctx.fillStyle = 'rgba(255,255,255,0.85)'
        ctx.font = '10px system-ui, sans-serif'
        ctx.fillText(`${fmt12(slot.start)} – ${fmt12(slot.end)}`, x + w / 2, y + h / 2 + 8)
      } else {
        ctx.fillStyle = '#ffffff'
        ctx.font = 'bold 10px system-ui, sans-serif'
        ctx.textBaseline = 'middle'
        ctx.fillText(student.name, x + w / 2, y + h / 2)
      }
      ctx.restore()
    }
  }
}
