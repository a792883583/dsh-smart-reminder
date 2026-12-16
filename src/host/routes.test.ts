import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ReminderStore } from './store.ts'
import {
  registerReminderRoutes,
  type ReminderRequestLike,
  type ReminderResponseLike,
  type ReminderRouteDeps,
  type ReminderRouteOptions,
} from './routes.ts'
import type { NotificationOptions } from './notifier.ts'

type RouteHandler = (req: ReminderRequestLike, res: ReminderResponseLike) => void | Promise<void>

class FakeRequest implements ReminderRequestLike {
  private readonly dataListeners: Array<(chunk: Buffer) => void> = []
  private readonly endListeners: Array<() => void> = []

  on(event: 'data', listener: (chunk: Buffer) => void): this
  on(event: 'end', listener: () => void): this
  on(event: 'data' | 'end', listener: ((chunk: Buffer) => void) | (() => void)): this {
    if (event === 'data') {
      this.dataListeners.push((chunk) => { Reflect.apply(listener, undefined, [chunk]) })
    } else {
      this.endListeners.push(() => { Reflect.apply(listener, undefined, []) })
    }
    return this
  }

  send(...chunks: string[]): void {
    for (const chunk of chunks) {
      for (const listener of this.dataListeners) listener(Buffer.from(chunk))
    }
    for (const listener of this.endListeners) listener()
  }
}

class FakeResponse implements ReminderResponseLike {
  status = 0
  headers: Record<string, string> = {}
  body = ''

  writeHead(status: number, headers: Record<string, string> = {}): this {
    this.status = status
    this.headers = headers
    return this
  }

  end(body = ''): this {
    this.body = body
    return this
  }
}

function createHarness(
  extraDeps: Omit<ReminderRouteDeps, 'webServer'> = {},
  options: ReminderRouteOptions = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-smart-reminder-routes-'))
  const store = new ReminderStore(join(dir, 'reminders.json'))
  const routes = new Map<string, RouteHandler>()
  const disposed: string[] = []
  const deps: ReminderRouteDeps = {
    ...extraDeps,
    webServer: {
      register(route) {
        routes.set(route.path, route.handler)
        return () => {
          routes.delete(route.path)
          disposed.push(route.path)
        }
      },
    },
  }
  const dispose = registerReminderRoutes(deps, store, options)
  return { dir, store, routes, disposed, dispose, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

type Harness = ReturnType<typeof createHarness>

async function call(harness: Harness, path: string, body?: string): Promise<FakeResponse> {
  const handler = harness.routes.get(path)
  assert.ok(handler, path)
  const req = new FakeRequest()
  const res = new FakeResponse()
  await handler(req, res)
  if (body !== undefined) req.send(body)
  return res
}

const routePaths = [
  '/api/reminders/gateway-status',
  '/api/reminders/list',
  '/api/reminders/save',
  '/api/reminders/toggle-complete',
  '/api/reminders/snooze',
  '/api/reminders/delete',
  '/api/reminders/export.ics',
  '/api/reminders/test-notify',
]

test('webServer 缺失时返回空清理函数', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-smart-reminder-routes-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new ReminderStore(join(dir, 'reminders.json'))
  const dispose = registerReminderRoutes({}, store)
  assert.equal(typeof dispose, 'function')
  assert.doesNotThrow(() => dispose())
})

test('注册 8 条 exact 路由，dispose 全部移除', (t) => {
  const harness = createHarness()
  t.after(harness.cleanup)

  assert.equal(harness.routes.size, 8)
  assert.deepEqual([...harness.routes.keys()].sort(), [...routePaths].sort())

  harness.dispose()
  assert.equal(harness.routes.size, 0)
  assert.equal(harness.disposed.length, 8)
  assert.deepEqual([...harness.disposed].sort(), [...routePaths].sort())
})

test('gateway-status 检测 send_chat_message 工具与异常兜底', async (t) => {
  const withoutTools = createHarness()
  t.after(withoutTools.cleanup)
  const res1 = await call(withoutTools, '/api/reminders/gateway-status')
  assert.equal(res1.status, 200)
  assert.equal(res1.headers['content-type'], 'application/json; charset=utf-8')
  assert.deepEqual(JSON.parse(res1.body), { ok: true, hasGateway: false, platforms: [] })

  const lookedUp: string[] = []
  const withTools = createHarness({
    tools: {
      get(name) {
        lookedUp.push(name)
        return name === 'send_chat_message' ? {} : undefined
      },
    },
  })
  t.after(withTools.cleanup)
  const res2 = await call(withTools, '/api/reminders/gateway-status')
  assert.deepEqual(lookedUp, ['send_chat_message'])
  assert.deepEqual(JSON.parse(res2.body), {
    ok: true,
    hasGateway: true,
    platforms: ['wecom-aibot', 'telegram', 'discord', 'email'],
  })

  const throwing = createHarness({ tools: { get() { throw new Error('boom') } } })
  t.after(throwing.cleanup)
  const res3 = await call(throwing, '/api/reminders/gateway-status')
  assert.deepEqual(JSON.parse(res3.body), { ok: true, hasGateway: false, platforms: [] })
})

test('list 返回全部事项', async (t) => {
  const harness = createHarness()
  t.after(harness.cleanup)
  const a = harness.store.add({
    title: 'A', dueAt: 1000, dueTimeStr: '2026-09-07 09:00', notifySystem: true,
  })
  const b = harness.store.add({
    title: 'B', dueAt: 2000, dueTimeStr: '2026-09-08 09:00', notifySystem: false,
  })

  const res = await call(harness, '/api/reminders/list')
  assert.equal(res.status, 200)
  const json = JSON.parse(res.body)
  assert.equal(json.ok, true)
  assert.deepEqual(json.items.map((item: { id: string }) => item.id), [a.id, b.id])
})

test('save 新建事项并支持分片请求体', async (t) => {
  const harness = createHarness()
  t.after(harness.cleanup)

  const single = await call(harness, '/api/reminders/save', JSON.stringify({
    title: '周会',
    dueAt: 1_800_000_000_000,
    dueTimeStr: '2027-01-15 08:00',
    description: '讨论计划',
  }))
  assert.equal(single.status, 200)
  const singleJson = JSON.parse(single.body)
  assert.equal(singleJson.ok, true)
  assert.equal(singleJson.item.title, '周会')
  assert.equal(singleJson.item.description, '讨论计划')
  assert.equal(harness.store.get(singleJson.item.id)?.title, '周会')

  const splitReq = new FakeRequest()
  const splitRes = new FakeResponse()
  const handler = harness.routes.get('/api/reminders/save')
  assert.ok(handler)
  await handler(splitReq, splitRes)
  splitReq.send('{"title":"拆', '块","dueAt":1800000000000,', '"dueTimeStr":"2027-01-15 09:00"}')
  const splitJson = JSON.parse(splitRes.body)
  assert.equal(splitJson.ok, true)
  assert.equal(splitJson.item.title, '拆块')
  assert.equal(harness.store.getAll().length, 2)
})

test('save 更新已有事项', async (t) => {
  const harness = createHarness()
  t.after(harness.cleanup)
  const item = harness.store.add({
    title: '旧标题', dueAt: 1000, dueTimeStr: '2026-09-07 09:00', notifySystem: true,
  })
  const future = Date.now() + 60 * 60 * 1000
  const res = await call(harness, '/api/reminders/save', JSON.stringify({
    id: item.id, title: '新标题', dueAt: future, dueTimeStr: '2026-09-08 09:00',
  }))
  assert.equal(res.status, 200)
  const json = JSON.parse(res.body)
  assert.equal(json.ok, true)
  assert.equal(json.item.id, item.id)
  assert.equal(json.item.title, '新标题')
  assert.equal(harness.store.get(item.id)?.status, 'pending')
})

test('save 参数缺失返回 400，非法 JSON 返回 500', async (t) => {
  const harness = createHarness()
  t.after(harness.cleanup)

  const missingTitle = await call(harness, '/api/reminders/save', JSON.stringify({ dueAt: 1000 }))
  assert.equal(missingTitle.status, 400)
  assert.deepEqual(JSON.parse(missingTitle.body), { ok: false, error: 'title and dueAt are required' })

  const missingDueAt = await call(harness, '/api/reminders/save', JSON.stringify({ title: 'x' }))
  assert.equal(missingDueAt.status, 400)
  assert.equal(JSON.parse(missingDueAt.body).ok, false)

  const invalidJson = await call(harness, '/api/reminders/save', '{')
  assert.equal(invalidJson.status, 500)
  assert.equal(JSON.parse(invalidJson.body).ok, false)
  assert.equal(harness.store.getAll().length, 0)
})

test('toggle-complete 完成/恢复与错误分支', async (t) => {
  const harness = createHarness()
  t.after(harness.cleanup)
  const item = harness.store.add({
    title: '打勾', dueAt: 1000, dueTimeStr: '2026-09-07 09:00', notifySystem: true,
  })

  const done = await call(harness, '/api/reminders/toggle-complete', JSON.stringify({ id: item.id }))
  assert.equal(done.status, 200)
  const doneJson = JSON.parse(done.body)
  assert.equal(doneJson.ok, true)
  assert.equal(doneJson.item.status, 'completed')

  const restored = await call(harness, '/api/reminders/toggle-complete', JSON.stringify({ id: item.id }))
  assert.equal(JSON.parse(restored.body).item.status, 'pending')

  const missing = await call(harness, '/api/reminders/toggle-complete', '{}')
  assert.equal(missing.status, 400)
  assert.equal(JSON.parse(missing.body).error, 'id is required')

  const unknown = await call(harness, '/api/reminders/toggle-complete', JSON.stringify({ id: 'missing' }))
  assert.equal(unknown.status, 200)
  assert.deepEqual(JSON.parse(unknown.body), { ok: false, item: null })
})

test('snooze 推迟事项、默认 15 分钟与错误分支', async (t) => {
  const harness = createHarness()
  t.after(harness.cleanup)
  const item = harness.store.add({
    title: '推迟', dueAt: 1000, dueTimeStr: '2026-09-07 09:00', notifySystem: true,
  })
  harness.store.update(item.id, { status: 'done' })

  const before = Date.now()
  const res = await call(harness, '/api/reminders/snooze', JSON.stringify({ id: item.id, minutes: 45 }))
  const after = Date.now()
  assert.equal(res.status, 200)
  const json = JSON.parse(res.body)
  assert.equal(json.ok, true)
  assert.equal(json.item.status, 'pending')
  assert.equal(json.item.snoozeCount, 1)
  assert.ok(json.item.dueAt >= before + 45 * 60_000)
  assert.ok(json.item.dueAt <= after + 45 * 60_000)

  const second = harness.store.add({
    title: '默认推迟', dueAt: 1000, dueTimeStr: '2026-09-07 09:00', notifySystem: true,
  })
  const beforeDefault = Date.now()
  const resDefault = await call(harness, '/api/reminders/snooze', JSON.stringify({ id: second.id }))
  const afterDefault = Date.now()
  const defaultItem = JSON.parse(resDefault.body).item
  assert.ok(defaultItem.dueAt >= beforeDefault + 15 * 60_000)
  assert.ok(defaultItem.dueAt <= afterDefault + 15 * 60_000)

  const missing = await call(harness, '/api/reminders/snooze', '{}')
  assert.equal(missing.status, 400)
  assert.equal(JSON.parse(missing.body).error, 'id is required')

  const unknown = await call(harness, '/api/reminders/snooze', JSON.stringify({ id: 'missing' }))
  assert.deepEqual(JSON.parse(unknown.body), { ok: false, item: null })
})

test('delete 删除事项并报告 deleted', async (t) => {
  const harness = createHarness()
  t.after(harness.cleanup)
  const item = harness.store.add({
    title: '删除', dueAt: 1000, dueTimeStr: '2026-09-07 09:00', notifySystem: true,
  })

  const first = await call(harness, '/api/reminders/delete', JSON.stringify({ id: item.id }))
  assert.equal(first.status, 200)
  assert.deepEqual(JSON.parse(first.body), { ok: true, deleted: true })
  assert.equal(harness.store.get(item.id), undefined)

  const second = await call(harness, '/api/reminders/delete', JSON.stringify({ id: item.id }))
  assert.deepEqual(JSON.parse(second.body), { ok: true, deleted: false })

  const missing = await call(harness, '/api/reminders/delete', '{}')
  assert.equal(missing.status, 400)
  assert.equal(JSON.parse(missing.body).error, 'id is required')
})

test('export.ics 返回日历附件并过滤取消事项', async (t) => {
  const harness = createHarness()
  t.after(harness.cleanup)
  harness.store.add({
    title: '保留事项', dueAt: Date.UTC(2026, 8, 7, 8, 0, 0), dueTimeStr: '2026-09-07 16:00', notifySystem: true,
  })
  const canceled = harness.store.add({
    title: '取消事项', dueAt: Date.UTC(2026, 8, 8, 8, 0, 0), dueTimeStr: '2026-09-08 16:00', notifySystem: true,
  })
  harness.store.update(canceled.id, { status: 'canceled' })

  const res = await call(harness, '/api/reminders/export.ics')
  assert.equal(res.status, 200)
  assert.equal(res.headers['content-type'], 'text/calendar; charset=utf-8')
  assert.equal(res.headers['content-disposition'], 'attachment; filename="dsh-reminders.ics"')
  assert.ok(res.body.startsWith('BEGIN:VCALENDAR'))
  assert.ok(res.body.includes('SUMMARY:保留事项'))
  assert.equal(res.body.includes('SUMMARY:取消事项'), false)
})

test('test-notify 使用注入的通知实现并返回成功/失败', async (t) => {
  const calls: NotificationOptions[] = []
  const success = createHarness({}, {
    notify: async (options) => {
      calls.push(options)
      return true
    },
  })
  t.after(success.cleanup)
  const res = await call(success, '/api/reminders/test-notify')
  assert.equal(res.status, 200)
  assert.deepEqual(JSON.parse(res.body), { ok: true, message: '系统通知已发送' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].title, '⏰ DSH 智能提醒')
  assert.equal(calls[0].message, '📌 事项： 开研发周会')

  const failure = createHarness({}, { notify: async () => false })
  t.after(failure.cleanup)
  const failed = await call(failure, '/api/reminders/test-notify')
  assert.deepEqual(JSON.parse(failed.body), { ok: false, message: '通知发送失败' })
})
