import test from 'node:test'
import assert from 'node:assert/strict'
import { formatQuickDate, parseQuickAdd } from './quick-parser.ts'

const base = new Date(2026, 8, 7, 8, 30, 0)

function expectParsed(input: string, title: string, dueTimeStr: string) {
  const result = parseQuickAdd(input, base)
  assert.equal(result.title, title, input)
  assert.equal(result.dueTimeStr, dueTimeStr, input)
  assert.ok(result.dueAt !== null, input)
  assert.equal(formatQuickDate(new Date(result.dueAt)), dueTimeStr, input)
  return result
}

test('formatQuickDate 补齐月日时分', () => {
  assert.equal(formatQuickDate(new Date(2026, 0, 2, 3, 4)), '2026-01-02 03:04')
})

test('空白输入返回空结果', () => {
  assert.deepEqual(parseQuickAdd('   ', base), { title: '', dueAt: null, dueTimeStr: null })
})

test('相对时长：分钟、小时与中文修饰词', () => {
  const minutes = expectParsed('30分钟后看烤箱', '看烤箱', '2026-09-07 09:00')
  assert.equal(minutes.dueAt, base.getTime() + 30 * 60 * 1000)
  assert.equal(minutes.matchedTimeText, '30分钟后')

  const twoHours = expectParsed('2小时后提交代码审查', '提交代码审查', '2026-09-07 10:30')
  assert.equal(twoHours.dueAt, base.getTime() + 2 * 60 * 60 * 1000)

  const halfHour = expectParsed('半小时后喝水', '喝水', '2026-09-07 09:00')
  assert.equal(halfHour.dueAt, base.getTime() + 30 * 60 * 1000)

  expectParsed('在30分钟后喝水', '喝水', '2026-09-07 09:00')
  expectParsed('过2小时后出发', '出发', '2026-09-07 10:30')
  expectParsed('30 分钟后喝水', '喝水', '2026-09-07 09:00')
  expectParsed('20分钟后出门', '出门', '2026-09-07 08:50')
})

test('英文与相对时间表达', () => {
  expectParsed('submit weekly report in 45 mins', 'submit weekly report', '2026-09-07 09:15')
  expectParsed('in 2 hours gym', 'gym', '2026-09-07 10:30')
  expectParsed('in 1 hour submit', 'submit', '2026-09-07 09:30')
  expectParsed('tomorrow 14:30 standup', 'standup', '2026-09-08 14:30')
  expectParsed('tomorrow 3pm review', 'review', '2026-09-08 15:00')
  expectParsed('tomorrow 3:30pm review', 'review', '2026-09-08 15:30')
})

test('明早 / 今天 / 今晚 / 明晚的默认时刻', () => {
  expectParsed('明早9点研发周会', '研发周会', '2026-09-08 09:00')
  expectParsed('今天下午3点开会', '开会', '2026-09-07 15:00')
  expectParsed('今天开会', '开会', '2026-09-07 10:00')
  expectParsed('今晚读书', '读书', '2026-09-07 20:00')
  expectParsed('明晚读书', '读书', '2026-09-08 19:00')

  const morning = expectParsed('明早', '明早', '2026-09-08 09:00')
  assert.equal(morning.matchedTimeText, '明天')

  const tomorrow = expectParsed('tomorrow review', 'review', '2026-09-08 10:00')
  assert.ok(tomorrow.matchedTimeText)
})

test('星期匹配：本周、下周与当天回绕', () => {
  expectParsed('周三复盘', '复盘', '2026-09-09 10:00')
  expectParsed('下周三复盘', '复盘', '2026-09-16 10:00')
  expectParsed('周日休息', '休息', '2026-09-13 10:00')
  expectParsed('周一例会', '例会', '2026-09-14 10:00')
  expectParsed('礼拜五天台见', '天台见', '2026-09-11 10:00')
  expectParsed('星期三上午9点例会', '例会', '2026-09-09 09:00')
  expectParsed('下周三下午3点开会', '开会', '2026-09-16 15:00')
  expectParsed('周五下午3点半项目复盘', '项目复盘', '2026-09-11 15:30')
  expectParsed('周五晚上8点半复盘', '复盘', '2026-09-11 20:30')
  expectParsed('周日 14:00 打球', '打球', '2026-09-13 14:00')
})

test('中文数字与时刻：三点、三点半、一刻、点分', () => {
  expectParsed('下午三点提醒我开会', '提醒我开会', '2026-09-07 15:00')
  expectParsed('下午三点半开会', '开会', '2026-09-07 15:30')
  expectParsed('上午10点一刻', '上午10点一刻', '2026-09-07 10:15')
  expectParsed('18点45开会', '开会', '2026-09-07 18:45')
  expectParsed('下午3点30开会', '开会', '2026-09-07 15:30')
  expectParsed('下午3:30开会', '开会', '2026-09-07 15:30')
  expectParsed('18:45开会', '开会', '2026-09-07 18:45')
  expectParsed('9:05 站会', '站会', '2026-09-07 09:05')
})

test('12 小时制 am/pm 边界', () => {
  expectParsed('3pm sync', 'sync', '2026-09-07 15:00')
  expectParsed('12pm 午餐', '午餐', '2026-09-07 12:00')
  expectParsed('12am 夜航', '夜航', '2026-09-08 00:00')
  expectParsed('明早9:30站会', '站会', '2026-09-08 09:30')
})

test('未指定日期且时间已过则顺延到次日', () => {
  const at8 = expectParsed('8点开会', '开会', '2026-09-08 08:00')
  assert.equal(at8.dueAt, new Date(2026, 8, 8, 8, 0, 0).getTime())

  expectParsed('8:30开会', '开会', '2026-09-08 08:30')
  expectParsed('3点半喝水', '喝水', '2026-09-08 03:30')
})

test('标题残留标点清理与纯时间输入回退原始文本', () => {
  expectParsed('，明早9点，研发周会', '研发周会', '2026-09-08 09:00')
  expectParsed('明早9点，开周会', '开周会', '2026-09-08 09:00')
  expectParsed('明早10点', '明早10点', '2026-09-08 10:00')
  expectParsed('下午3点', '下午3点', '2026-09-07 15:00')
  expectParsed('中午12点', '中午12点', '2026-09-07 12:00')
})

test('无时间输入回退到次日 09:00 且不记录 matchedTimeText', () => {
  const result = parseQuickAdd('买咖啡豆', base)
  assert.equal(result.title, '买咖啡豆')
  assert.equal(result.dueTimeStr, '2026-09-08 09:00')
  assert.equal(result.dueAt, new Date(2026, 8, 8, 9, 0, 0).getTime())
  assert.equal(result.matchedTimeText, undefined)
})
