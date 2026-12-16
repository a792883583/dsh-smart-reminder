import test from 'node:test'
import assert from 'node:assert/strict'
import { generateIcalString } from './ical.ts'
import type { ReminderItem } from './types.ts'

function makeItem(overrides: Partial<ReminderItem> = {}): ReminderItem {
  return {
    id: 'rem_1',
    title: '开周会',
    description: '讨论计划',
    dueAt: Date.UTC(2026, 8, 7, 8, 30, 0),
    dueTimeStr: '2026-09-07 16:30',
    status: 'pending',
    createdAt: Date.UTC(2026, 8, 1, 0, 0, 0),
    notifySystem: true,
    ...overrides,
  }
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1
}

test('生成完整 VCALENDAR 头、CRLF 分行与 UTC 时间', () => {
  const ics = generateIcalString([makeItem()])
  const lines = ics.split('\r\n')

  assert.equal(lines[0], 'BEGIN:VCALENDAR')
  assert.ok(lines.includes('VERSION:2.0'))
  assert.ok(lines.includes('PRODID:-//DeepSeek Harness//DSH Smart Reminder//CN'))
  assert.ok(lines.includes('CALSCALE:GREGORIAN'))
  assert.ok(lines.includes('METHOD:PUBLISH'))
  assert.ok(lines.includes('X-WR-TIMEZONE:Asia/Shanghai'))
  assert.ok(lines.includes('UID:rem_1@dsh-smart-reminder'))
  assert.ok(lines.includes('DTSTAMP:20260901T000000Z'))
  assert.ok(lines.includes('DTSTART:20260907T083000Z'))
  assert.ok(lines.includes('DTEND:20260907T090000Z'))
  assert.equal(lines[lines.length - 1], 'END:VCALENDAR')
  assert.equal(ics.replace(/\r\n/g, '').includes('\n'), false)
})

test('DTEND 恒为 DTSTART 后 30 分钟，可跨日跨年', () => {
  const ics = generateIcalString([makeItem({ dueAt: Date.UTC(2026, 11, 31, 23, 50, 0) })])
  assert.ok(ics.includes('DTSTART:20261231T235000Z'))
  assert.ok(ics.includes('DTEND:20270101T002000Z'))
})

test('转义 title 与 description 中的反斜杠、分号、逗号和换行', () => {
  const title = '周会; 方案, 讨论\\A\n第二行'
  const description = '备注, 1; 2\\3\n行'
  const ics = generateIcalString([makeItem({ title, description })])

  assert.ok(ics.includes('SUMMARY:周会\\; 方案\\, 讨论\\\\A\\n第二行'))
  assert.ok(ics.includes('DESCRIPTION:备注\\, 1\\; 2\\\\3\\n行'))
  assert.ok(ics.includes('DESCRIPTION:Reminder: 周会\\; 方案\\, 讨论\\\\A\\n第二行'))
  assert.equal(count(ics, 'END:VCALENDAR'), 1)
})

test('description 为空时使用默认文案', () => {
  const ics = generateIcalString([makeItem({ description: '' })])
  assert.ok(ics.includes('DESCRIPTION:DSH 智能提醒设定'))
})

test('循环规则按 daily/weekly/monthly 输出且 none 不出现 RRULE', () => {
  const ics = generateIcalString([
    makeItem({ id: 'd', repeat: 'daily' }),
    makeItem({ id: 'w', repeat: 'weekly' }),
    makeItem({ id: 'm', repeat: 'monthly' }),
    makeItem({ id: 'n', repeat: 'none' }),
  ])
  assert.equal(count(ics, 'RRULE:FREQ=DAILY'), 1)
  assert.equal(count(ics, 'RRULE:FREQ=WEEKLY'), 1)
  assert.equal(count(ics, 'RRULE:FREQ=MONTHLY'), 1)
  assert.equal(count(ics, 'RRULE:'), 3)
})

test('每个未取消事项都包含 VALARM，取消事项被跳过', () => {
  const ics = generateIcalString([
    makeItem({ id: 'a' }),
    makeItem({ id: 'b' }),
    makeItem({ id: 'c', status: 'canceled' }),
  ])
  assert.equal(count(ics, 'BEGIN:VEVENT'), 2)
  assert.equal(count(ics, 'BEGIN:VALARM'), 2)
  assert.equal(count(ics, 'TRIGGER:-PT5M'), 2)
  assert.equal(count(ics, 'ACTION:DISPLAY'), 2)
  assert.equal(ics.includes('c@dsh-smart-reminder'), false)
})

test('状态映射：completed 为 COMPLETED，其他未取消状态为 CONFIRMED', () => {
  const ics = generateIcalString([
    makeItem({ id: 'done1', status: 'completed' }),
    makeItem({ id: 'done2', status: 'done' }),
    makeItem({ id: 'snoozed', status: 'snoozed' }),
  ])
  assert.equal(count(ics, 'STATUS:COMPLETED'), 1)
  assert.equal(count(ics, 'STATUS:CONFIRMED'), 2)
})

test('空列表仍输出合法空日历', () => {
  const ics = generateIcalString([])
  assert.equal(ics, [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DeepSeek Harness//DSH Smart Reminder//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:DSH 智能提醒日历',
    'X-WR-TIMEZONE:Asia/Shanghai',
    'END:VCALENDAR',
  ].join('\r\n'))
  assert.equal(ics.includes('VEVENT'), false)
})
