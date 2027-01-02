import test from 'node:test'
import assert from 'node:assert/strict'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { parseReminderDue, registerReminderTools, type ReminderToolDeps, type ReminderToolsStore } from './tools.ts'
import type { ReminderItem } from '../core/types.ts'

class FakeStore implements ReminderToolsStore {
  items: ReminderItem[] = []
  adds: Array<Parameters<ReminderToolsStore['add']>[0]> = []
  snoozed: Array<{ id: string; minutes: number }> = []
  deletedIds: string[] = []
  updates: Array<{ id: string; patch: Partial<ReminderItem> }> = []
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

  update(id: string, patch: Partial<ReminderItem>): ReminderItem | null {
    this.updates.push({ id, patch })
    const index = this.items.findIndex((candidate) => candidate.id === id)
    const item = this.items[index]
    if (item === undefined) return null
    const updated: ReminderItem = { ...item, ...patch }
    this.items[index] = updated
    return { ...updated }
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

interface PromptStub {
  section(input: { name: string; order: number; text: string }): unknown
  getSectionOrder?: (name: string) => unknown
}

function createToolHarnessWithPrompt(systemPrompt: PromptStub) {
  return createToolHarness(new FakeStore(), systemPrompt)
}

function createToolHarness(store: FakeStore = new FakeStore(), systemPrompt?: PromptStub) {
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
    ...(systemPrompt === undefined ? {} : { get: (name: string) => name === 'systemPrompt' ? systemPrompt : undefined }),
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

test('注册 6 个工具并暴露正确的参数 schema', (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)

  assert.deepEqual([...harness.definitions.keys()].sort(), [
    'cancel_reminder',
    'complete_reminder',
    'list_reminders',
    'set_reminder',
    'snooze_reminder',
    'update_reminder',
  ])

  const setReminder = harness.definitions.get('set_reminder')
  assert.ok(setReminder)
  assert.match(setReminder.description, /提醒/)
  const params = JSON.stringify(setReminder.parameters)
  assert.match(params, /"required":\["title","dueTime"\]/)
  assert.match(params, /"enum":\["none","daily","weekly","monthly"\]/)
  assert.match(params, /"enum":\["wecom-aibot","telegram","discord","email","none"\]/)
  assert.match(params, /"enum":\["high","medium","low"\]/)
  assert.match(params, /"notifySystem":\{"type":"boolean"/)
  assert.deepEqual(setReminder.output.schema, { type: 'string' })

  for (const definition of harness.definitions.values()) {
    assert.equal(typeof definition.description, 'string')
    assert.equal(typeof definition.execute, 'function')
  }

  harness.dispose()
  assert.equal(harness.disposed.length, 6)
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
    dueTime: '2029-09-01 16:30',
    description: '带资料',
    repeat: 'weekly',
    pushPlatform: 'wecom-aibot',
    pushTarget: 'u1',
  })

  assert.equal(typeof text, 'string')
  assert.match(text, /研发周会/)
  assert.match(text, /2029-09-01 16:30/)
  assert.match(text, /rem_fake_1/)
  assert.match(text, /推送渠道：wecom-aibot \(u1\)/)
  assert.match(text, /循环：weekly/)

  const added = harness.store.adds[0]
  assert.ok(added)
  assert.equal(added.title, '研发周会')
  assert.equal(added.dueAt, new Date(2029, 8, 1, 16, 30).getTime())
  assert.equal(added.dueTimeStr, '2029-09-01 16:30')
  assert.equal(added.description, '带资料')
  assert.equal(added.repeat, 'weekly')
  assert.equal(added.pushPlatform, 'wecom-aibot')
  assert.equal(added.pushTarget, 'u1')
  assert.equal(added.notifySystem, true)
})

test('set_reminder 默认值、空标题与参数校验', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)

  await runTool(harness.definitions, 'set_reminder', { title: '喝水', dueTime: '2029-09-02 10:00' })
  const added = harness.store.adds[0]
  assert.ok(added)
  assert.equal(added.description, '')
  assert.equal(added.repeat, 'none')
  assert.equal(added.notifySystem, true)

  const blank = await runTool(harness.definitions, 'set_reminder', { title: '   ', dueTime: '2029-09-02 10:00' })
  assert.equal(blank, '错误：标题 title 不能为空')
  assert.equal(harness.store.adds.length, 1)

  await assert.rejects(
    () => runTool(harness.definitions, 'set_reminder', { title: '缺时间' }),
    /invalid arguments/,
  )
})

test('set_reminder 无法解析的时间明确报错且不创建（不再静默改成 10 分钟后）', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  const text = await runTool(harness.definitions, 'set_reminder', { title: '相对时间', dueTime: '一个说不清的时间' })
  assert.match(text, /^错误：无法识别提醒时间/)
  assert.equal(harness.store.adds.length, 0)
})

test('set_reminder 支持自然语言相对时间与显式时区 ISO 时间', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  const before = Date.now()
  const relText = await runTool(harness.definitions, 'set_reminder', { title: '看烤箱', dueTime: '30分钟后' })
  const after = Date.now()
  assert.match(relText, /智能提醒日历/)
  const relAdded = harness.store.adds[0]
  assert.ok(relAdded)
  assert.ok(relAdded.dueAt >= before + 30 * 60_000 && relAdded.dueAt <= after + 30 * 60_000)
  assert.equal(relAdded.dueTimeStr, formatLocal(new Date(relAdded.dueAt)))

  const isoText = await runTool(harness.definitions, 'set_reminder', { title: '跨时区会议', dueTime: '2029-09-01T08:30:00Z' })
  assert.match(isoText, /2029-09-01/)
  assert.equal(harness.store.adds[1]?.dueAt, Date.parse('2029-09-01T08:30:00Z'))
})

test('set_reminder 拒绝已过去的时间', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  const text = await runTool(harness.definitions, 'set_reminder', { title: '过期', dueTime: '2020-01-01 09:00' })
  assert.match(text, /必须晚于当前时间/)
  assert.equal(harness.store.adds.length, 0)
})

test('parseReminderDue 解析显式本地时间/日期/ISO/自然语言，非法日期返回 null', () => {
  const base = new Date(2026, 8, 7, 9, 0, 0)
  assert.deepEqual(parseReminderDue('2029-09-01 16:30', base), { dueAt: new Date(2029, 8, 1, 16, 30).getTime(), dueTimeStr: '2029-09-01 16:30' })
  assert.deepEqual(parseReminderDue('2029/9/1', base), { dueAt: new Date(2029, 8, 1, 9, 0).getTime(), dueTimeStr: '2029-09-01 09:00' })
  assert.equal(parseReminderDue('2029-02-30 10:00', base), null)
  assert.equal(parseReminderDue('', base), null)
  assert.equal(parseReminderDue('随便一个时间', base), null)
  const relative = parseReminderDue('30分钟后', base)
  assert.equal(relative?.dueAt, base.getTime() + 30 * 60_000)
  const iso = parseReminderDue('2029-09-01T08:30:00Z', base)
  assert.equal(iso?.dueAt, Date.parse('2029-09-01T08:30:00Z'))
})

test('注册 systemPrompt guidance 并在 dispose 时释放', (t) => {
  const sections: Array<{ name: string; order: number; text: string }> = []
  let guidanceDisposed = false
  const harness = createToolHarnessWithPrompt({
    section(input) { sections.push(input); return () => { guidanceDisposed = true } },
    getSectionOrder: () => 2500,
  })
  t.after(harness.dispose)
  assert.equal(sections.length, 1)
  assert.equal(sections[0]?.name, 'tool:dsh-smart-reminder')
  assert.equal(sections[0]?.order, 2500)
  assert.match(sections[0]?.text ?? '', /智能提醒日历/)
  assert.match(sections[0]?.text ?? '', /set_reminder/)
  assert.match(sections[0]?.text ?? '', /不要用 cron_panel_/)
  harness.dispose()
  assert.equal(guidanceDisposed, true)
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

test('update_reminder 原位修改字段、时间与推送并保留 ID', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  harness.store.items = [makeReminder({ id: 'rem_1', title: '旧标题', description: '旧备注', repeat: 'none' })]

  const text = await runTool(harness.definitions, 'update_reminder', {
    id: 'rem_1',
    title: ' 新标题 ',
    dueTime: '2029-09-01 16:30',
    description: '新备注',
    repeat: 'weekly',
    pushPlatform: 'telegram',
    pushTarget: 'u1',
  })
  assert.match(text, /已更新提醒「新标题」/)
  assert.match(text, /保留原 ID：rem_1/)
  assert.match(text, /2029-09-01 16:30/)
  assert.match(text, /循环：weekly/)
  assert.match(text, /推送：telegram \(u1\)/)
  assert.equal(harness.store.updates.length, 1)
  assert.deepEqual(harness.store.updates[0]?.id, 'rem_1')
  assert.equal(harness.store.updates[0]?.patch.title, '新标题')
  assert.equal(harness.store.updates[0]?.patch.dueAt, new Date(2029, 8, 1, 16, 30).getTime())
  assert.equal(harness.store.updates[0]?.patch.dueTimeStr, '2029-09-01 16:30')
  assert.equal(harness.store.updates[0]?.patch.description, '新备注')
  assert.equal(harness.store.updates[0]?.patch.repeat, 'weekly')
  assert.equal(harness.store.updates[0]?.patch.pushPlatform, 'telegram')
  assert.equal(harness.store.updates[0]?.patch.pushTarget, 'u1')
  assert.equal(harness.store.items[0]?.id, 'rem_1')
  assert.equal(harness.store.items[0]?.createdAt, 1)
})

test('update_reminder 支持清除推送并将已完成事项改到未来时间后恢复待办', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  harness.store.items = [makeReminder({ id: 'done_1', status: 'completed', completedAt: 12345, pushPlatform: 'telegram', pushTarget: 'u1' })]

  const text = await runTool(harness.definitions, 'update_reminder', { id: 'done_1', dueTime: '2029-09-02 10:00', pushPlatform: 'none' })
  assert.match(text, /已更新提醒/)
  assert.equal(harness.store.updates[0]?.patch.status, 'pending')
  assert.equal(harness.store.updates[0]?.patch.completedAt, undefined)
  assert.equal(harness.store.updates[0]?.patch.pushPlatform, undefined)
  assert.equal(harness.store.updates[0]?.patch.pushTarget, undefined)
  assert.equal(harness.store.items[0]?.status, 'pending')
  assert.equal(harness.store.items[0]?.pushPlatform, undefined)
  assert.equal(harness.store.items[0]?.dueTimeStr, '2029-09-02 10:00')
})

test('update_reminder 异常输入明确拒绝且不修改 store', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  harness.store.items = [makeReminder({ id: 'rem_1', title: '保持原样' })]

  assert.match(await runTool(harness.definitions, 'update_reminder', { id: 'none', title: '无' }), /未找到 ID 为 none/)
  assert.match(await runTool(harness.definitions, 'update_reminder', { id: 'rem_1' }), /没有提供要修改的字段/)
  assert.match(await runTool(harness.definitions, 'update_reminder', { id: 'rem_1', title: '   ' }), /标题 title 不能为空/)
  assert.match(await runTool(harness.definitions, 'update_reminder', { id: 'rem_1', dueTime: '一个说不清的时间' }), /无法识别提醒时间/)
  assert.match(await runTool(harness.definitions, 'update_reminder', { id: 'rem_1', dueTime: '2020-01-01 09:00' }), /必须晚于当前时间/)
  assert.equal(harness.store.updates.length, 0)
  assert.equal(harness.store.items[0]?.title, '保持原样')
  await assert.rejects(() => runTool(harness.definitions, 'update_reminder', { id: 'rem_1', repeat: 'yearly' }), /invalid arguments/)
  await assert.rejects(() => runTool(harness.definitions, 'update_reminder', {}), /invalid arguments/)
})

test('priority 与 notifySystem 可在 set_reminder 设定并由 update_reminder 修改', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)

  const created = await runTool(harness.definitions, 'set_reminder', {
    title: '高优且静音',
    dueTime: '2029-09-03 09:00',
    priority: 'high',
    notifySystem: false,
  })
  assert.match(created, /优先级：high/)
  assert.match(created, /系统弹窗：关闭/)
  assert.equal(harness.store.adds[0]?.priority, 'high')
  assert.equal(harness.store.adds[0]?.notifySystem, false)
  assert.equal(harness.store.items[0]?.priority, 'high')
  assert.equal(harness.store.items[0]?.notifySystem, false)

  const id = harness.store.items[0]?.id ?? ''
  const updated = await runTool(harness.definitions, 'update_reminder', { id, priority: 'low', notifySystem: true })
  assert.match(updated, /已更新提醒/)
  assert.match(updated, /优先级：low/)
  assert.match(updated, /系统通知：开启/)
  assert.equal(harness.store.updates[0]?.patch.priority, 'low')
  assert.equal(harness.store.updates[0]?.patch.notifySystem, true)
  assert.equal(harness.store.items[0]?.priority, 'low')
  assert.equal(harness.store.items[0]?.notifySystem, true)

  const defaults = await runTool(harness.definitions, 'set_reminder', { title: '默认字段', dueTime: '2029-09-04 09:00' })
  assert.match(defaults, /优先级：medium/)
  assert.match(defaults, /系统弹窗：开启/)
  assert.equal(harness.store.adds[1]?.priority, 'medium')
  assert.equal(harness.store.adds[1]?.notifySystem, true)

  await assert.rejects(() => runTool(harness.definitions, 'set_reminder', { title: 'x', dueTime: '2029-09-05 09:00', priority: 'urgent' }), /invalid arguments/)
  await assert.rejects(() => runTool(harness.definitions, 'set_reminder', { title: 'x', dueTime: '2029-09-05 09:00', notifySystem: 'yes' }), /invalid arguments/)
  await assert.rejects(() => runTool(harness.definitions, 'update_reminder', { id, priority: 'urgent' }), /invalid arguments/)
  await assert.rejects(() => runTool(harness.definitions, 'update_reminder', { id, notifySystem: 'no' }), /invalid arguments/)
})

test('list_reminders 支持 priority 过滤与 sort=priority 排序', async (t) => {
  const harness = createToolHarness()
  t.after(harness.dispose)
  harness.store.items = [
    makeReminder({ id: 'low', title: '低优', priority: 'low', status: 'pending', dueAt: 100, dueTimeStr: '2027-01-15 08:00' }),
    makeReminder({ id: 'high-late', title: '高优较晚', priority: 'high', status: 'pending', dueAt: 300, dueTimeStr: '2027-01-15 10:00' }),
    makeReminder({ id: 'medium', title: '普通', priority: 'medium', status: 'pending', dueAt: 200, dueTimeStr: '2027-01-15 09:00' }),
    makeReminder({ id: 'high-early', title: '高优较早', priority: 'high', status: 'pending', dueAt: 150, dueTimeStr: '2027-01-15 08:30' }),
    makeReminder({ id: 'done-high', title: '已完成高优', priority: 'high', status: 'done', dueAt: 120, dueTimeStr: '2027-01-15 08:10' }),
    makeReminder({ id: 'default-priority', title: '未设优先级', status: 'pending', dueAt: 250, dueTimeStr: '2027-01-15 09:30' }),
  ]

  const sorted = await runTool(harness.definitions, 'list_reminders', { sort: 'priority' })
  assert.match(sorted, /upcoming，共 5 条/)
  const order = ['高优较早', '高优较晚', '普通', '未设优先级', '低优']
  for (let i = 0; i < order.length - 1; i += 1) {
    assert.ok(sorted.indexOf(order[i] ?? '') < sorted.indexOf(order[i + 1] ?? ''), `${order[i]} before ${order[i + 1]}`)
  }
  assert.equal(sorted.includes('已完成高优'), false)

  const highs = await runTool(harness.definitions, 'list_reminders', { type: 'all', priority: 'high', sort: 'priority' })
  assert.match(highs, /all，共 3 条/)
  assert.ok(highs.indexOf('已完成高优') < highs.indexOf('高优较早'))
  assert.ok(highs.indexOf('高优较早') < highs.indexOf('高优较晚'))
  assert.equal(highs.includes('普通'), false)
  assert.equal(highs.includes('低优'), false)

  await assert.rejects(() => runTool(harness.definitions, 'list_reminders', { priority: 'urgent' }), /invalid arguments/)
  await assert.rejects(() => runTool(harness.definitions, 'list_reminders', { sort: 'random' }), /invalid arguments/)
})
