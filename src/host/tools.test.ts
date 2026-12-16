import test from 'node:test'
import assert from 'node:assert/strict'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { registerReminderTools, type ReminderToolDeps, type ReminderToolsStore } from './tools.ts'
import type { ReminderItem } from '../core/types.ts'

class FakeStore implements ReminderToolsStore {
  items: ReminderItem[] = []
  adds: Array<Parameters<ReminderToolsStore['add']>[0]> = []
  snoozed: Array<{ id: string; minutes: number }> = []
  deletedIds: string[] = []
  private seq = 0

  getAll(): ReminderItem[] {
    return [...this.items]
  }

  add(input: Parameters<ReminderToolsStore['add']>[0]): ReminderItem {
    this.adds.push(input)
    const item: ReminderItem = {
      id: input.id || `rem_fake_${++this.seq}`,
      title: input.title,
      description: input.description || '',
      dueAt: input.dueAt,
      dueTimeStr: input.dueTimeStr,
      status: 'pending',
      createdAt: 1000 + this.seq,
      notifySystem: input.notifySystem !== false,
      repeat: input.repeat || 'none',
      snoozeCount: 0,
      priority: input.priority,
      pushPlatform: input.pushPlatform,
      pushTarget: input.pushTarget,
    }
    this.items.push(item)
    return item
  }

  delete(id: string): boolean {
    this.deletedIds.push(id)
    const before = this.items.length
    this.items = this.items.filter((item) => item.id !== id)
    return this.items.length !== before
  }

  toggleComplete(id: string): ReminderItem | null {
    const item = this.items.find((candidate) => candidate.id === id)
    if (!item) return null
    if (item.status === 'completed') {
      item.status = 'pending'
      item.completedAt = undefined
    } else {
      item.status = 'completed'
      item.completedAt = Date.now()
    }
    return { ...item }
  }

  snooze(id: string, minutes: number): ReminderItem | null {
    this.snoozed.push({ id, minutes })
    const item = this.items.find((candidate) => candidate.id === id)
    if (!item) return null
    const dueAt = Date.now() + minutes * 60_000
    item.dueAt = dueAt
    item.dueTimeStr = formatLocal(new Date(dueAt))
    item.status = 'pending'
    item.snoozeCount = (item.snoozeCount || 0) + 1
    return { ...item }
  }
}

function formatLocal(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  const h = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return y + '-' + m + '-' + d + ' ' + h + ':' + min
}

function makeReminder(overrides: Partial<ReminderItem>): ReminderItem {
  return {
    id: 'rem_seed',
    title: '事项',
    description: '',
    dueAt: 1_800_000_000_000,
    dueTimeStr: '2027-01-15 08:00',
    status: 'pending',
    createdAt: 1,
    notifySystem: true,
    ...overrides,
  }
}

function createToolHarness(store: FakeStore = new FakeStore()) {
  const definitions = new Map<string, ToolDefinition>()
  const disposed: string[] = []
  const deps: ReminderToolDeps = {
    tools: {
      register(definition) {
        definitions.set(definition.name, definition)
        return () => {
          disposed.push(definition.name)
          definitions.delete(definition.name)
        }
      },
    },
  }
  const dispose = registerReminderTools(deps, store)
  return { definitions, disposed, dispose, store }
}

async function runTool(
  definitions: Map<string, ToolDefinition>,
  name: string,
  args: unknown,
): Promise<string> {
  const definition = definitions.get(name)
  assert.ok(definition, name)
  return await Reflect.apply(definition.execute, definition, [args])
}

test('注册 5 个工具并暴露正确的参数 schema', (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)

  assert.deepEqual([...harness.definitions.keys()].sort(), [
    'cancel_reminder',
    'complete_reminder',
    'list_reminders',
    'set_reminder',
    'snooze_reminder',
  ])

  const setReminder = harness.definitions.get('set_reminder')
  assert.ok(setReminder)
  assert.match(setReminder.description, /提醒/)
  const params = JSON.stringify(setReminder.parameters)
  assert.match(params, /"required":\["title","dueTime"\]/)
  assert.match(params, /"enum":\["none","daily","weekly","monthly"\]/)
  assert.match(params, /"enum":\["wecom-aibot","telegram","discord","email","none"\]/)
  assert.deepEqual(setReminder.output.schema, { type: 'string' })

  for (const definition of harness.definitions.values()) {
    assert.equal(typeof definition.description, 'string')
    assert.equal(typeof definition.execute, 'function')
  }

  harness.dispose()
  assert.equal(harness.disposed.length, 5)
  assert.equal(harness.definitions.size, 0)
})

test('ctx.tools 缺失时返回空清理函数', () => {
  const store = new FakeStore()
  const dispose = registerReminderTools({}, store)
  assert.equal(typeof dispose, 'function')
  assert.doesNotThrow(() => dispose())
})

test('set_reminder 解析时间并写入 store', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  const text = await runTool(harness.definitions, 'set_reminder', {
    title: ' 研发周会 ',
    dueTime: '2026-09-01 16:30',
    description: '带资料',
    repeat: 'weekly',
    pushPlatform: 'wecom-aibot',
    pushTarget: 'u1',
  })

  assert.equal(typeof text, 'string')
  assert.match(text, /研发周会/)
  assert.match(text, /2026-09-01 16:30/)
  assert.match(text, /rem_fake_1/)
  assert.match(text, /推送渠道：wecom-aibot \(u1\)/)
  assert.match(text, /循环：weekly/)

  const added = harness.store.adds[0]
  assert.ok(added)
  assert.equal(added.title, '研发周会')
  assert.equal(added.dueAt, new Date(2026, 8, 1, 16, 30).getTime())
  assert.equal(added.dueTimeStr, '2026-09-01 16:30')
  assert.equal(added.description, '带资料')
  assert.equal(added.repeat, 'weekly')
  assert.equal(added.pushPlatform, 'wecom-aibot')
  assert.equal(added.pushTarget, 'u1')
  assert.equal(added.notifySystem, true)
})

test('set_reminder 默认值、空标题与参数校验', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)

  await runTool(harness.definitions, 'set_reminder', { title: '喝水', dueTime: '2026-09-02 10:00' })
  const added = harness.store.adds[0]
  assert.ok(added)
  assert.equal(added.description, '')
  assert.equal(added.repeat, 'none')
  assert.equal(added.notifySystem, true)

  const blank = await runTool(harness.definitions, 'set_reminder', { title: '   ', dueTime: '2026-09-02 10:00' })
  assert.equal(blank, '错误：标题 title 不能为空')
  assert.equal(harness.store.adds.length, 1)

  await assert.rejects(
    () => runTool(harness.definitions, 'set_reminder', { title: '缺时间' }),
    /invalid arguments/,
  )
})

test('set_reminder 无法解析的时间回退到 10 分钟后', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  const before = Date.now()
  await runTool(harness.definitions, 'set_reminder', { title: '相对时间', dueTime: '明天上午十点' })
  const after = Date.now()

  const added = harness.store.adds[0]
  assert.ok(added)
  assert.ok(added.dueAt >= before + 10 * 60_000)
  assert.ok(added.dueAt <= after + 10 * 60_000)
  assert.equal(added.dueTimeStr, formatLocal(new Date(added.dueAt)))
})

test('list_reminders 过滤、排序并按状态显示标记', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  harness.store.items = [
    makeReminder({ id: 'p2', title: '稍后待办', status: 'pending', dueAt: 300, dueTimeStr: '2027-01-17 08:00' }),
    makeReminder({ id: 'p1', title: '较早待办', status: 'pending', dueAt: 100, dueTimeStr: '2027-01-15 08:00' }),
    makeReminder({ id: 'c1', title: '已完成', status: 'completed', dueAt: 200, dueTimeStr: '2027-01-16 08:00' }),
    makeReminder({ id: 'd1', title: '已响铃', status: 'done', dueAt: 200, dueTimeStr: '2027-01-16 08:00' }),
    makeReminder({ id: 'd2', title: '更早响铃', status: 'done', dueAt: 150, dueTimeStr: '2027-01-15 12:00' }),
    makeReminder({ id: 's1', title: '已推迟', status: 'snoozed', dueAt: 250, dueTimeStr: '2027-01-16 12:00' }),
    makeReminder({ id: 'x1', title: '已取消', status: 'canceled', dueAt: 180, dueTimeStr: '2027-01-15 15:00' }),
  ]

  const upcoming = await runTool(harness.definitions, 'list_reminders', {})
  assert.equal(typeof upcoming, 'string')
  assert.match(upcoming, /upcoming，共 2 条/)
  assert.ok(upcoming.indexOf('较早待办') < upcoming.indexOf('稍后待办'))
  assert.equal(upcoming.includes('已响铃'), false)
  assert.equal(upcoming.includes('已完成'), false)

  const history = await runTool(harness.definitions, 'list_reminders', { type: 'history' })
  assert.match(history, /history，共 3 条/)
  assert.ok(history.indexOf('ID: d1') < history.indexOf('ID: x1'))
  assert.ok(history.indexOf('ID: x1') < history.indexOf('ID: d2'))
  assert.ok(history.includes('已取消'))
  assert.equal(history.includes('已完成'), false)

  const all = await runTool(harness.definitions, 'list_reminders', { type: 'all' })
  assert.match(all, /all，共 7 条/)
  assert.ok(all.includes('⏳ 待提醒'))
  assert.ok(all.includes('🔔 已响铃'))
  assert.ok(all.includes('✅ 已完成'))
  assert.ok(all.includes('⏰ 已推迟'))
  assert.ok(all.includes('❌ 已取消'))
})

test('list_reminders 空结果与最多 20 条截断', async (t) => {
  const empty = createToolHarness()
  t.after(empty.dispose)
  const message = await runTool(empty.definitions, 'list_reminders', { type: 'upcoming' })
  assert.equal(message, '当前没有相关的提醒事项记录 (upcoming)。')

  const many = createToolHarness()
  t.after(many.dispose)
  many.store.items = Array.from({ length: 21 }, (_, index) =>
    makeReminder({ id: `p${index}`, title: `批量${index}`, status: 'pending', dueAt: index, dueTimeStr: '2027-01-15 08:00' }),
  )
  const truncated = await runTool(many.definitions, 'list_reminders', {})
  assert.match(truncated, /upcoming，共 21 条/)
  assert.equal(truncated.split('\n').length, 21)
  assert.equal(truncated.includes('批量20'), false)
})

test('cancel_reminder 删除存在与不存在的提醒', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  harness.store.items = [makeReminder({ id: 'rem_1', title: '要取消' })]

  const ok = await runTool(harness.definitions, 'cancel_reminder', { id: 'rem_1' })
  assert.match(ok, /已成功取消/)
  assert.equal(harness.store.items.length, 0)
  assert.deepEqual(harness.store.deletedIds, ['rem_1'])

  const missing = await runTool(harness.definitions, 'cancel_reminder', { id: 'rem_1' })
  assert.match(missing, /未找到 ID 为 rem_1 的提醒事项/)
})

test('complete_reminder 完成、恢复与不存在', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  harness.store.items = [makeReminder({ id: 'rem_1', title: '打勾' })]

  const done = await runTool(harness.definitions, 'complete_reminder', { id: 'rem_1' })
  assert.match(done, /已标记完成/)
  assert.equal(harness.store.items[0].status, 'completed')

  const restored = await runTool(harness.definitions, 'complete_reminder', { id: 'rem_1' })
  assert.match(restored, /已恢复为待办/)
  assert.equal(harness.store.items[0].status, 'pending')

  const missing = await runTool(harness.definitions, 'complete_reminder', { id: 'none' })
  assert.match(missing, /未找到 ID 为 none/)
})

test('snooze_reminder 推迟分钟数、默认值与最小值夹取', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  harness.store.items = [
    makeReminder({ id: 'rem_1', title: '推迟' }),
    makeReminder({ id: 'rem_2', title: '默认推迟' }),
    makeReminder({ id: 'rem_3', title: '零分钟' }),
    makeReminder({ id: 'rem_4', title: '负分钟' }),
  ]

  const thirty = await runTool(harness.definitions, 'snooze_reminder', { id: 'rem_1', minutes: 30 })
  assert.match(thirty, /已推迟 30 分钟/)
  assert.deepEqual(harness.store.snoozed[0], { id: 'rem_1', minutes: 30 })
  assert.equal(harness.store.items[0].snoozeCount, 1)

  const defaulted = await runTool(harness.definitions, 'snooze_reminder', { id: 'rem_2' })
  assert.match(defaulted, /已推迟 15 分钟/)
  assert.deepEqual(harness.store.snoozed[1], { id: 'rem_2', minutes: 15 })

  const zero = await runTool(harness.definitions, 'snooze_reminder', { id: 'rem_3', minutes: 0 })
  assert.match(zero, /已推迟 15 分钟/)
  assert.deepEqual(harness.store.snoozed[2], { id: 'rem_3', minutes: 15 })

  const clamped = await runTool(harness.definitions, 'snooze_reminder', { id: 'rem_4', minutes: -5 })
  assert.match(clamped, /已推迟 1 分钟/)
  assert.deepEqual(harness.store.snoozed[3], { id: 'rem_4', minutes: 1 })

  const missing = await runTool(harness.definitions, 'snooze_reminder', { id: 'none' })
  assert.match(missing, /未找到 ID 为 none/)

  await assert.rejects(
    () => runTool(harness.definitions, 'snooze_reminder', { id: 'rem_1', minutes: '10' }),
    /invalid arguments/,
  )
})
