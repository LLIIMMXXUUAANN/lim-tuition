import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Exercise the actual TypeScript helpers without adding a test-runner dependency.
function loadTs(relativePath) {
  const filename = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', relativePath)
  const mod = new Module(filename)
  mod.filename = filename
  mod.paths = Module._nodeModulePaths(path.dirname(filename))
  const nativeRequire = mod.require.bind(mod)
  mod.require = id => id === '@/lib/utils' ? loadTs('src/lib/utils.ts') : nativeRequire(id)
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
  })
  mod._compile(outputText, filename)
  return mod.exports
}

const { computeScheduleWindow, computeScheduleLayout, scheduleMinuteY, scheduleCanvasHeight, scheduleTimeLabels, drawScheduleToCtx,
  SCHEDULE_CELL_H, PNG_PAD, PNG_TITLE_H, PNG_GAP, PNG_HEADER_H } =
  loadTs('src/shared/lib/timetable-canvas.ts')
const students = (...times) => times.map(([start, end]) => ({
  name: 'Student', classSchedule: [{ day: 'Monday', start, end }],
}))

test('pads the screenshot schedule through 10:30 PM', () => {
  const result = computeScheduleWindow(students(['10:00', '12:00'], ['21:00', '22:00']))
  assert.equal(result.startMin, 570)
  assert.equal(result.endMin, 1350)
  assert.equal(result.activeSlots[0], '09:30')
  assert.equal(result.activeSlots.at(-1), '22:00')
  assert.equal(result.activeSlots.length, 26)
})

test('supports classes outside the former fixed teaching hours', () => {
  const result = computeScheduleWindow(students(['06:00', '07:00'], ['22:30', '23:00']))
  assert.equal(result.startMin, 330)
  assert.equal(result.endMin, 1410)
  assert.equal(result.activeSlots[0], '05:30')
  assert.equal(result.activeSlots.at(-1), '23:00')
})

test('rounds unusual times outward while preserving at least 30 minutes of padding', () => {
  const result = computeScheduleWindow(students(['10:15', '11:45']))
  assert.equal(result.startMin, 570)
  assert.equal(result.endMin, 750)
})

test('clamps padding to the current day', () => {
  const result = computeScheduleWindow(students(['00:15', '01:00'], ['23:00', '23:45']))
  assert.equal(result.startMin, 0)
  assert.equal(result.endMin, 1440)
  assert.equal(result.activeSlots.length, 48)
  assert.equal(result.activeSlots.at(-1), '23:30')
})

test('empty schedules have no invented display hours', () => {
  assert.deepEqual(computeScheduleWindow([]), { startMin: 0, endMin: 0, activeSlots: [] })
})

test('midnight boundaries are labelled as 12 AM', () => {
  const labels = scheduleTimeLabels(0, 1440)
  assert.deepEqual(labels[0], { time: '00:00', minute: 0 })
  assert.deepEqual(labels.at(-1), { time: '00:00', minute: 1440 })
  assert.deepEqual(scheduleTimeLabels(0, 0), [])
})

test('PNG height follows the calculated row count', () => {
  const data = students(['21:00', '22:00'])
  assert.equal(scheduleCanvasHeight(data),
    PNG_PAD * 2 + PNG_TITLE_H + PNG_GAP + PNG_HEADER_H + 4 * SCHEDULE_CELL_H)
})

test('PNG labels show whole hours without labelling half-hour padding', () => {
  const labels = []
  const ctx = new Proxy({}, {
    get: (_, key) => key === 'fillText' ? text => labels.push(text) : () => {},
    set: () => true,
  })
  drawScheduleToCtx(ctx, students(['10:00', '12:00'], ['21:00', '22:00']))
  assert.ok(!labels.includes('9:30 AM'))
  assert.ok(!labels.includes('10:30 PM'))
  assert.ok(labels.includes('10:00 AM'))
  assert.ok(labels.includes('10:00 PM'))
})

test('collapses long globally empty gaps and preserves outer padding', () => {
  const layout = computeScheduleLayout(students(['10:00', '12:00'], ['16:00', '17:00'], ['20:00', '22:00']))
  assert.deepEqual(layout.rows.filter(row => row.collapsed).map(row => [row.startMin, row.endMin]),
    [[720, 960], [1020, 1200]])
  assert.equal(layout.rows[0].startMin, 570)
  assert.equal(layout.rows.at(-1).endMin, 1350)
  assert.equal(layout.height, 14 * SCHEDULE_CELL_H)
  assert.equal(scheduleMinuteY(layout, 720) - scheduleMinuteY(layout, 600), 4 * SCHEDULE_CELL_H)
  assert.equal(scheduleMinuteY(layout, 960) - scheduleMinuteY(layout, 720), SCHEDULE_CELL_H)
  assert.ok(!layout.labels.some(label => ['13:00', '14:00', '15:00', '18:00', '19:00'].includes(label.time)))
})

test('keeps short gaps and any row occupied on another day', () => {
  const data = students(['10:00', '12:00'], ['13:30', '14:00'], ['16:00', '17:00'])
  data[1].classSchedule[0].day = 'Tuesday'
  const layout = computeScheduleLayout(data)
  assert.deepEqual(layout.rows.filter(row => row.collapsed).map(row => [row.startMin, row.endMin]), [[840, 960]])
  assert.equal(scheduleMinuteY(layout, 840) - scheduleMinuteY(layout, 810), SCHEDULE_CELL_H)
})

test('preserves partial-hour classes and has a safe empty layout', () => {
  const layout = computeScheduleLayout(students(['10:15', '11:45'], ['16:15', '17:15']))
  assert.equal(scheduleMinuteY(layout, 705) - scheduleMinuteY(layout, 615), 3 * SCHEDULE_CELL_H)
  assert.deepEqual(computeScheduleLayout([]), { rows: [], height: 0, labels: [] })
})

test('collapses a two-hour gap at quarter-hour boundaries without resizing classes', () => {
  const layout = computeScheduleLayout(students(['10:15', '12:15'], ['14:15', '15:15']))
  assert.deepEqual(layout.rows.filter(row => row.collapsed).map(row => [row.startMin, row.endMin]), [[735, 855]])
  assert.equal(scheduleMinuteY(layout, 735) - scheduleMinuteY(layout, 615), 4 * SCHEDULE_CELL_H)
  assert.equal(scheduleMinuteY(layout, 915) - scheduleMinuteY(layout, 855), 2 * SCHEDULE_CELL_H)
})

test('PNG drops labels inside collapsed gaps and uses the compact height', () => {
  const data = students(['10:00', '12:00'], ['16:00', '17:00'], ['20:00', '22:00'])
  const labels = []
  const ctx = new Proxy({}, {
    get: (_, key) => key === 'fillText' ? text => labels.push(text) : () => {},
    set: () => true,
  })
  drawScheduleToCtx(ctx, data)
  assert.ok(!labels.includes('1:00 PM'))
  assert.ok(!labels.includes('6:00 PM'))
  assert.ok(labels.includes('4:00 PM'))
  assert.equal(scheduleCanvasHeight(data), PNG_PAD * 2 + PNG_TITLE_H + PNG_GAP + PNG_HEADER_H + 14 * SCHEDULE_CELL_H)
})
