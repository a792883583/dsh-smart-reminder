import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ReminderStore } from './store.ts'
import type { ReminderItem } from '../core/types.ts'

type AddInput = Parameters<ReminderStore['add']>[0]

const sampleDue = new Date(2026, 8, 7, 16, 30, 0, 0)

function createEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-smart-reminder-store-'))
  const file = join(dir, 'reminders.json')
  const store = new ReminderStore(file)
  return { dir, file, store, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

function addSample(store: ReminderStore, overrides: Partial<AddInput> = {}): ReminderItem {
  return store.add({
    title: '样本事项',
    dueAt: sampleDue.getTime(),
    dueTimeStr: '2026-09-07 16:30',
    notifySystem: true,
    ...overrides,
  })
}

function formatLocal(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  const h = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return y + '-' + m + '-' + d + ' ' + h + ':' + min
}

test('首次构造会创建空存储文件', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  assert.equal(existsSync(env.file), true)
  assert.deepEqual(JSON.parse(readFileSync(env.file, 'utf-8')), { version: 1, items: [] })
  assert.deepEqual(env.store.getAll(), [])
})

test('add 补齐默认字段并持久化', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  const before = Date.now()
  const item = env.store.add({
    title: '开周会',
    dueAt: sampleDue.getTime(),
    dueTimeStr: '2026-09-07 16:30',
    notifySystem: true,
  })
  const after = Date.now()

  assert.ok(item.id.startsWith('rem_'))
  assert.equal(item.title, '开周会')
  assert.equal(item.description, '')
  assert.equal(item.status, 'pending')
  assert.equal(item.dueAt, sampleDue.getTime())
  assert.equal(item.dueTimeStr, '2026-09-07 16:30')
  assert.equal(item.notifySystem, true)
  assert.equal(item.repeat, 'none')
  assert.equal(item.snoozeCount, 0)
  assert.equal(item.completedAt, undefined)
  assert.ok(item.createdAt >= before && item.createdAt <= after)

  assert.deepEqual(env.store.getAll(), [item])
  assert.equal(env.store.get(item.id)?.title, '开周会')

  const reloaded = new ReminderStore(env.file)
  assert.equal(reloaded.getAll().length, 1)
  assert.equal(reloaded.get(item.id)?.title, item.title)
  assert.equal(reloaded.get(item.id)?.createdAt, item.createdAt)
  const raw = JSON.parse(readFileSync(env.file, 'utf-8'))
  assert.equal(raw.version, 1)
  assert.equal(raw.items.length, 1)
  assert.equal(raw.items[0].id, item.id)
})

test('add 保留显式 id 与可选字段，notifySystem=false 生效', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  const item = addSample(env.store, {
    id: 'rem_custom',
    description: '带备注',
    notifySystem: false,
    repeat: 'weekly',
    pushPlatform: 'telegram',
    pushTarget: 'group_1',
  })

  assert.equal(item.id, 'rem_custom')
  assert.equal(item.description, '带备注')
  assert.equal(item.notifySystem, false)
  assert.equal(item.repeat, 'weekly')
  assert.equal(item.pushPlatform, 'telegram')
  assert.equal(item.pushTarget, 'group_1')
})

test('update 合并字段、返回 null 与未来 dueAt 状态重置', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  assert.equal(env.store.update('missing', { title: 'x' }), null)

  const item = addSample(env.store)
  env.store.update(item.id, { status: 'done', triggeredAt: 100 })
  const futureDue = Date.now() + 60 * 60 * 1000
  const updated = env.store.update(item.id, { title: '改名', dueAt: futureDue })
  assert.equal(updated?.title, '改名')
  assert.equal(updated?.dueAt, futureDue)
  assert.equal(updated?.status, 'pending')
  assert.equal(updated?.triggeredAt, 100)

  assert.equal(new ReminderStore(env.file).get(item.id)?.title, '改名')

  const completed = addSample(env.store, { title: '已完成事项' })
  env.store.update(completed.id, { status: 'completed' })
  const stillCompleted = env.store.update(completed.id, { dueAt: Date.now() + 60_000 })
  assert.equal(stillCompleted?.status, 'completed')
})

test('toggleComplete 打勾与恢复并持久化', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  assert.equal(env.store.toggleComplete('missing'), null)

  const item = addSample(env.store)
  const done = env.store.toggleComplete(item.id)
  assert.equal(done?.status, 'completed')
  assert.equal(typeof done?.completedAt, 'number')
  assert.equal(new ReminderStore(env.file).get(item.id)?.status, 'completed')

  const restored = env.store.toggleComplete(item.id)
  assert.equal(restored?.status, 'pending')
  assert.equal(restored?.completedAt, undefined)
  const raw = JSON.parse(readFileSync(env.file, 'utf-8'))
  assert.equal(Object.hasOwn(raw.items[0], 'completedAt'), false)
})

test('toggleComplete 的 daily/weekly/monthly 自动生成下一周期待办', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  const daily = addSample(env.store, { title: '每日站会', repeat: 'daily', description: '群内同步' })
  env.store.toggleComplete(daily.id)
  const dailyNext = env.store.getAll().find((i) => i.id !== daily.id)
  const dailyDate = new Date(sampleDue)
  dailyDate.setDate(dailyDate.getDate() + 1)
  assert.equal(dailyNext?.status, 'pending')
  assert.equal(dailyNext?.dueAt, dailyDate.getTime())
  assert.equal(dailyNext?.dueTimeStr, formatLocal(dailyDate))
  assert.equal(dailyNext?.repeat, 'daily')
  assert.equal(dailyNext?.title, '每日站会')
  assert.equal(dailyNext?.description, '群内同步')

  const weekly = addSample(env.store, { title: '每周周报', repeat: 'weekly' })
  env.store.toggleComplete(weekly.id)
  const weeklyNext = env.store.getAll().find((i) => i.title === '每周周报' && i.status === 'pending')
  const weeklyDate = new Date(sampleDue)
  weeklyDate.setDate(weeklyDate.getDate() + 7)
  assert.equal(weeklyNext?.dueAt, weeklyDate.getTime())
  assert.equal(weeklyNext?.dueTimeStr, formatLocal(weeklyDate))

  const monthlyDue = new Date(2026, 8, 15, 16, 30, 0, 0)
  const monthly = addSample(env.store, {
    title: '每月复盘',
    repeat: 'monthly',
    dueAt: monthlyDue.getTime(),
    dueTimeStr: '2026-09-15 16:30',
  })
  env.store.toggleComplete(monthly.id)
  const monthlyNext = env.store.getAll().find((i) => i.title === '每月复盘' && i.status === 'pending')
  const monthlyDate = new Date(monthlyDue)
  monthlyDate.setMonth(monthlyDate.getMonth() + 1)
  assert.equal(monthlyNext?.dueAt, monthlyDate.getTime())
  assert.equal(monthlyNext?.dueTimeStr, formatLocal(monthlyDate))
})

test('重复生成下一周期时不会创建重复待办', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  const item = addSample(env.store, { title: '重复事项', repeat: 'daily' })
  env.store.toggleComplete(item.id)
  assert.equal(env.store.getAll().length, 2)

  env.store.toggleComplete(item.id)
  env.store.toggleComplete(item.id)
  assert.equal(env.store.getAll().length, 2)
})

test('snooze 重置 pending、累加次数并更新到期时间', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  assert.equal(env.store.snooze('missing', 15), null)

  const item = addSample(env.store)
  env.store.update(item.id, { status: 'done' })
  const before = Date.now()
  const snoozed = env.store.snooze(item.id, 15)
  const after = Date.now()
  assert.equal(snoozed?.status, 'pending')
  assert.equal(snoozed?.snoozeCount, 1)
  assert.ok(snoozed !== null)
  assert.ok(snoozed.dueAt >= before + 15 * 60_000)
  assert.ok(snoozed.dueAt <= after + 15 * 60_000)
  assert.equal(snoozed.dueTimeStr, formatLocal(new Date(snoozed.dueAt)))

  const twice = env.store.snooze(item.id, 10)
  assert.equal(twice?.snoozeCount, 2)
  assert.equal(new ReminderStore(env.file).get(item.id)?.snoozeCount, 2)
})

test('delete 返回是否删除并持久化', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  const a = addSample(env.store, { title: 'A' })
  addSample(env.store, { title: 'B' })
  assert.equal(env.store.delete(a.id), true)
  assert.equal(env.store.get(a.id), undefined)
  assert.equal(env.store.getAll().length, 1)
  assert.equal(env.store.delete(a.id), false)
  assert.equal(new ReminderStore(env.file).getAll().length, 1)
})

test('getPendingDue 仅返回 pending 且 dueAt <= now 的事项', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  const now = 1_800_000_000_000
  const dueNow = addSample(env.store, { id: 'dueNow', dueAt: now })
  const dueBefore = addSample(env.store, { id: 'dueBefore', dueAt: now - 1 })
  addSample(env.store, { id: 'future', dueAt: now + 1 })
  const completed = addSample(env.store, { id: 'completed', dueAt: now - 10 })
  env.store.update(completed.id, { status: 'completed' })
  const done = addSample(env.store, { id: 'done', dueAt: now - 10 })
  env.store.update(done.id, { status: 'done' })
  const canceled = addSample(env.store, { id: 'canceled', dueAt: now - 10 })
  env.store.update(canceled.id, { status: 'canceled' })

  assert.deepEqual(env.store.getPendingDue(now).map((i) => i.id), [dueNow.id, dueBefore.id])
  assert.deepEqual(env.store.getPendingDue(now - 2), [])
})

test('getMissedCatchup 应用 48 小时窗口、pending 与补发标记过滤', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  const now = 1_800_000_000_000
  const hour = 3_600_000
  const within = addSample(env.store, { id: 'within', dueAt: now - hour })
  const boundary = addSample(env.store, { id: 'boundary', dueAt: now - 48 * hour })
  addSample(env.store, { id: 'tooOld', dueAt: now - 48 * hour - 1 })
  addSample(env.store, { id: 'exactlyNow', dueAt: now })
  addSample(env.store, { id: 'future', dueAt: now + hour })
  const completed = addSample(env.store, { id: 'completed', dueAt: now - hour })
  env.store.update(completed.id, { status: 'completed' })
  const flagged = addSample(env.store, { id: 'flagged', dueAt: now - hour })
  env.store.update(flagged.id, { isMissedCatchup: true })

  assert.deepEqual(env.store.getMissedCatchup(now).map((i) => i.id), [within.id, boundary.id])
  assert.deepEqual(env.store.getMissedCatchup(now, 0), [])
})

test('损坏的 JSON 不会崩溃，下一次写入会恢复存储', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  writeFileSync(env.file, '{broken', 'utf-8')
  const originalWarn = console.warn
  console.warn = () => {}
  let recovered: ReminderStore
  try {
    recovered = new ReminderStore(env.file)
  } finally {
    console.warn = originalWarn
  }
  assert.deepEqual(recovered.getAll(), [])

  const added = addSample(recovered, { title: '恢复后事项' })
  assert.equal(new ReminderStore(env.file).get(added.id)?.title, '恢复后事项')
})

test('items 非数组时按空列表处理', (t) => {
  const env = createEnv()
  t.after(env.cleanup)

  writeFileSync(env.file, JSON.stringify({ version: 1, items: 'oops' }), 'utf-8')
  const store = new ReminderStore(env.file)
  assert.deepEqual(store.getAll(), [])
})
