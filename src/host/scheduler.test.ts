import test from 'node:test'
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ReminderScheduler } from './scheduler.ts'
import { ReminderStore } from './store.ts'
import type { NotificationOptions } from './notifier.ts'

function createEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-smart-reminder-scheduler-'))
  const store = new ReminderStore(join(dir, 'reminders.json'))
  return { store, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

function formatLocal(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  const h = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return y + '-' + m + '-' + d + ' ' + h + ':' + min
}

test('checkDue 只触发到期 pending，并按 notifySystem 发送通知', async (t) => {
  const env = createEnv()
  t.after(env.cleanup)
  const now = new Date(2026, 8, 7, 8, 30, 0, 0).getTime()

  const due = env.store.add({
    title: '开会', description: '讨论计划', dueAt: now - 1, dueTimeStr: '2026-09-07 08:29', notifySystem: true,
  })
  const boundary = env.store.add({
    title: '喝水', dueAt: now, dueTimeStr: '2026-09-07 08:30', notifySystem: true,
  })
  const silent = env.store.add({
    title: '静默', dueAt: now - 1, dueTimeStr: '2026-09-07 08:29', notifySystem: false,
  })
  const future = env.store.add({
    title: '未来', dueAt: now + 1, dueTimeStr: '2026-09-07 08:31', notifySystem: true,
  })
  const completed = env.store.add({
    title: '已完成', dueAt: now - 1, dueTimeStr: '2026-09-07 08:29', notifySystem: true,
  })
  env.store.update(completed.id, { status: 'completed' })
  const done = env.store.add({
    title: '已响铃', dueAt: now - 1, dueTimeStr: '2026-09-07 08:29', notifySystem: true,
  })
  env.store.update(done.id, { status: 'done' })

  const notifications: NotificationOptions[] = []
  const scheduler = new ReminderScheduler({}, env.store, {
    now: () => now,
    notify: (options) => { notifications.push(options) },
  })

  await scheduler.checkDue()

  for (const item of [due, boundary, silent]) {
    const updated = env.store.get(item.id)
    assert.equal(updated?.status, 'done')
    assert.equal(updated?.triggeredAt, now)
  }
  assert.equal(env.store.get(future.id)?.status, 'pending')
  assert.equal(env.store.get(completed.id)?.status, 'completed')
  assert.deepEqual(notifications, [
    { title: '开会', message: '讨论计划' },
    { title: '喝水', message: ' ' },
  ])

  await scheduler.checkDue()
  assert.equal(notifications.length, 2)
})

test('checkDue 推送 send_chat_message，失败不影响后续处理', async (t) => {
  const env = createEnv()
  t.after(env.cleanup)
  const now = new Date(2026, 8, 7, 8, 30, 0, 0).getTime()

  const okItem = env.store.add({
    title: '推送',
    description: '备注',
    dueAt: now - 1,
    dueTimeStr: '2026-09-07 08:29',
    notifySystem: false,
    pushPlatform: 'telegram',
    pushTarget: 'chat_1',
  })
  const badItem = env.store.add({
    title: '推送失败',
    dueAt: now - 1,
    dueTimeStr: '2026-09-07 08:29',
    notifySystem: false,
    pushPlatform: 'wecom-aibot',
    pushTarget: 'chat_2',
  })

  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  let failNext = false
  const ctx = {
    tools: {
      get(name: string) {
        return {
          execute(args: Record<string, unknown>) {
            calls.push({ name, args })
            if (failNext) return Promise.reject(new Error('network down'))
            failNext = true
            return Promise.resolve('ok')
          },
        }
      },
    },
  }

  const originalWarn = console.warn
  console.warn = () => {}
  try {
    const scheduler = new ReminderScheduler(ctx, env.store, { now: () => now, notify: () => {} })
    await scheduler.checkDue()
    await new Promise((resolve) => setImmediate(resolve))
  } finally {
    console.warn = originalWarn
  }

  assert.equal(env.store.get(okItem.id)?.status, 'done')
  assert.equal(env.store.get(badItem.id)?.status, 'done')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].name, 'send_chat_message')
  assert.deepEqual(calls[0].args, {
    platform: 'telegram',
    target: 'chat_1',
    title: '⏰ 推送',
    message: '**【定时提醒】**\n\n📌 **推送**\n📝 备注',
  })
  assert.equal(calls[1].args.platform, 'wecom-aibot')
})

test('checkDue 为 daily/weekly/monthly 生成下一周期事项', async (t) => {
  const env = createEnv()
  t.after(env.cleanup)
  const due = new Date(2026, 8, 7, 16, 30, 0, 0)
  const now = due.getTime() + 1000

  const daily = env.store.add({
    title: '每日', description: '说明', dueAt: due.getTime(), dueTimeStr: formatLocal(due),
    notifySystem: false, repeat: 'daily',
  })
  await new ReminderScheduler({}, env.store, { now: () => now, notify: () => {} }).checkDue()

  const dailyNext = env.store.getAll().find((item) => item.title === '每日' && item.status === 'pending')
  const nextDaily = new Date(due)
  nextDaily.setDate(nextDaily.getDate() + 1)
  assert.ok(dailyNext)
  assert.equal(dailyNext.dueAt, nextDaily.getTime())
  assert.equal(dailyNext.dueTimeStr, formatLocal(nextDaily))
  assert.equal(dailyNext.repeat, 'daily')
  assert.equal(dailyNext.description, '说明')
  assert.equal(env.store.get(daily.id)?.status, 'done')

  const weeklyDue = new Date(2026, 8, 10, 9, 0, 0, 0)
  const weekly = env.store.add({
    title: '每周', dueAt: weeklyDue.getTime(), dueTimeStr: formatLocal(weeklyDue), notifySystem: false, repeat: 'weekly',
  })
  await new ReminderScheduler({}, env.store, { now: () => weeklyDue.getTime() + 1, notify: () => {} }).checkDue()
  const weeklyNext = env.store.getAll().find((item) => item.title === '每周' && item.status === 'pending')
  const nextWeekly = new Date(weeklyDue)
  nextWeekly.setDate(nextWeekly.getDate() + 7)
  assert.equal(weeklyNext?.dueAt, nextWeekly.getTime())

  const monthlyDue = new Date(2026, 8, 15, 16, 30, 0, 0)
  const monthly = env.store.add({
    title: '每月', dueAt: monthlyDue.getTime(), dueTimeStr: formatLocal(monthlyDue), notifySystem: false, repeat: 'monthly',
  })
  await new ReminderScheduler({}, env.store, { now: () => monthlyDue.getTime() + 1, notify: () => {} }).checkDue()
  const monthlyNext = env.store.getAll().find((item) => item.title === '每月' && item.status === 'pending')
  const nextMonthly = new Date(monthlyDue)
  nextMonthly.setMonth(nextMonthly.getMonth() + 1)
  assert.equal(monthlyNext?.dueAt, nextMonthly.getTime())
  assert.equal(env.store.get(weekly.id)?.status, 'done')
  assert.equal(env.store.get(monthly.id)?.status, 'done')
})

test('checkMissedCatchup 汇总并标记窗口内漏发事项', async (t) => {
  const env = createEnv()
  t.after(env.cleanup)
  const now = 1_800_000_000_000
  const hour = 3_600_000

  const first = env.store.add({
    title: '错过 A', dueAt: now - hour, dueTimeStr: '2027-01-15 08:00', notifySystem: true,
  })
  const second = env.store.add({
    title: '错过 B', dueAt: now - 2 * hour, dueTimeStr: '2027-01-15 07:00', notifySystem: true,
  })
  const old = env.store.add({
    title: '太久', dueAt: now - 49 * hour, dueTimeStr: '2027-01-13 07:00', notifySystem: true,
  })
  const future = env.store.add({
    title: '未来', dueAt: now + hour, dueTimeStr: '2027-01-15 10:00', notifySystem: true,
  })

  const notifications: NotificationOptions[] = []
  const scheduler = new ReminderScheduler({}, env.store, {
    now: () => now,
    notify: (options) => { notifications.push(options) },
  })

  await scheduler.checkMissedCatchup()
  assert.deepEqual(notifications, [{
    title: '⚠️ 2 项离线错过的待办',
    message: '错过 A\n错过 B',
  }])
  for (const item of [first, second]) {
    const updated = env.store.get(item.id)
    assert.equal(updated?.isMissedCatchup, true)
    assert.equal(updated?.triggeredAt, now)
    assert.equal(updated?.status, 'done')
  }
  assert.equal(env.store.get(old.id)?.isMissedCatchup, undefined)
  assert.equal(env.store.get(future.id)?.isMissedCatchup, undefined)

  await scheduler.checkMissedCatchup()
  assert.equal(notifications.length, 1)

  // 补发过的条目不能再被 2 秒轮询逐条通知一次（49 小时前的 old 不在 48 小时补发窗口，仍会单独触发）。
  await scheduler.checkDue()
  assert.equal(notifications.some((n) => n.title === '错过 A' || n.title === '错过 B'), false)
  for (const item of [first, second]) assert.equal(env.store.get(item.id)?.status, 'done')
})

test('start 先同步补发离线漏发，2 秒轮询不再逐条重复通知', (t) => {
  const env = createEnv()
  t.after(env.cleanup)
  const now = new Date(2026, 8, 7, 8, 30, 0, 0).getTime()
  const missed = env.store.add({
    title: '离线错过', dueAt: now - 60_000, dueTimeStr: '2026-09-07 08:29', notifySystem: true,
  })
  const notifications: NotificationOptions[] = []
  const scheduler = new ReminderScheduler({}, env.store, {
    now: () => now,
    notify: (options) => { notifications.push(options) },
  })
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  try {
    scheduler.start()
    assert.equal(notifications.length, 1)
    assert.equal(notifications[0]?.title.includes('离线错过'), true)
    assert.equal(env.store.get(missed.id)?.status, 'done')
    assert.equal(env.store.get(missed.id)?.isMissedCatchup, true)
    mock.timers.tick(4000)
    assert.equal(notifications.length, 1)
  } finally {
    scheduler.stop()
    mock.timers.reset()
  }
})

test('start 每 2 秒轮询、重复 start 幂等、stop 后停止', async (t) => {
  const env = createEnv()
  t.after(env.cleanup)
  const now = new Date(2026, 8, 7, 8, 30, 0, 0).getTime()
  env.store.add({
    title: '到点', dueAt: now, dueTimeStr: '2026-09-07 08:30', notifySystem: true,
  })

  const notifications: NotificationOptions[] = []
  const scheduler = new ReminderScheduler({}, env.store, {
    now: () => now,
    notify: (options) => { notifications.push(options) },
  })

  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  try {
    scheduler.start()
    scheduler.start()
    mock.timers.tick(1999)
    assert.equal(notifications.length, 0)
    mock.timers.tick(1)
    assert.equal(notifications.length, 1)
    assert.equal(env.store.getAll()[0].status, 'done')

    scheduler.stop()
    const stopped = env.store.add({
      title: '停止后', dueAt: now - 1, dueTimeStr: '2026-09-07 08:29', notifySystem: true,
    })
    env.store.update(stopped.id, { isMissedCatchup: true })
    mock.timers.tick(2000)
    assert.equal(notifications.length, 1)
    assert.equal(env.store.get(stopped.id)?.status, 'pending')
  } finally {
    scheduler.stop()
    mock.timers.reset()
  }
})
