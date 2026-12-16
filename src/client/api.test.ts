import test from 'node:test'
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { ReminderApi } from './api.ts'

interface FetchCall {
  url: string
  init?: RequestInit
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function setupFetch(respond: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: FetchCall[] = []
  const fetchMock = mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init })
    return await respond(url, init)
  })
  return { calls, restore: () => { fetchMock.mock.restore() } }
}

test('getGatewayStatus 返回网关能力，网络错误时安全回退', async (t) => {
  const success = setupFetch(() => jsonResponse({ ok: true, hasGateway: true, platforms: ['telegram', 'discord'] }))
  t.after(success.restore)
  const api = new ReminderApi()
  assert.deepEqual(await api.getGatewayStatus(), { ok: true, hasGateway: true, platforms: ['telegram', 'discord'] })
  assert.equal(success.calls.length, 1)
  assert.equal(success.calls[0].url, '/api/reminders/gateway-status')
  assert.equal(success.calls[0].init, undefined)
  success.restore()

  const failed = setupFetch(() => { throw new Error('offline') })
  t.after(failed.restore)
  assert.deepEqual(await api.getGatewayStatus(), { ok: false, hasGateway: false, platforms: [] })
})

test('getList 根据 ok 字段返回列表或空数组', async (t) => {
  let call = 0
  const stub = setupFetch(() => {
    call += 1
    if (call === 1) return jsonResponse({ ok: true, items: [{ id: 'rem_1', title: 'A' }] })
    return jsonResponse({ ok: false })
  })
  t.after(stub.restore)

  const api = new ReminderApi()
  const first = await api.getList()
  assert.equal(first.length, 1)
  assert.equal(first[0].id, 'rem_1')
  assert.deepEqual(await api.getList(), [])
  assert.deepEqual(stub.calls.map((entry) => entry.url), ['/api/reminders/list', '/api/reminders/list'])
})

test('save 以 JSON POST 提交并返回 item', async (t) => {
  let call = 0
  const stub = setupFetch(() => {
    call += 1
    if (call === 1) return jsonResponse({ ok: true, item: { id: 'rem_1', title: '周会' } })
    return jsonResponse({ ok: false })
  })
  t.after(stub.restore)

  const api = new ReminderApi()
  const saved = await api.save({ id: 'rem_1', title: '周会', dueAt: 123 })
  assert.equal(saved?.id, 'rem_1')
  assert.equal(stub.calls[0].url, '/api/reminders/save')
  assert.equal(stub.calls[0].init?.method, 'POST')
  assert.deepEqual(stub.calls[0].init?.headers, { 'content-type': 'application/json' })
  assert.deepEqual(JSON.parse(String(stub.calls[0].init?.body)), { id: 'rem_1', title: '周会', dueAt: 123 })

  assert.equal(await api.save({ title: '失败' }), null)
})

test('toggleComplete、snooze 提交正确的 POST body 并返回 item', async (t) => {
  let call = 0
  const stub = setupFetch(() => {
    call += 1
    if (call === 1) return jsonResponse({ ok: true, item: { id: 'rem_1', status: 'completed' } })
    if (call === 2) return jsonResponse({ ok: true, item: { id: 'rem_1', snoozeCount: 1 } })
    return jsonResponse({ ok: false })
  })
  t.after(stub.restore)

  const api = new ReminderApi()
  const completed = await api.toggleComplete('rem_1')
  assert.equal(completed?.status, 'completed')
  assert.equal(stub.calls[0].url, '/api/reminders/toggle-complete')
  assert.equal(stub.calls[0].init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(stub.calls[0].init?.body)), { id: 'rem_1' })

  const snoozed = await api.snooze('rem_1', 20)
  assert.equal(snoozed?.snoozeCount, 1)
  assert.equal(stub.calls[1].url, '/api/reminders/snooze')
  assert.deepEqual(JSON.parse(String(stub.calls[1].init?.body)), { id: 'rem_1', minutes: 20 })

  assert.equal(await api.toggleComplete('rem_2'), null)
  assert.equal(await api.snooze('rem_2', 20), null)
})

test('delete 依据 ok 与 deleted 返回布尔值', async (t) => {
  let call = 0
  const stub = setupFetch(() => {
    call += 1
    if (call <= 2) return jsonResponse({ ok: true, deleted: call === 1 })
    return jsonResponse({ ok: false, deleted: true })
  })
  t.after(stub.restore)

  const api = new ReminderApi()
  assert.equal(await api.delete('rem_1'), true)
  assert.equal(await api.delete('rem_1'), false)
  assert.equal(await api.delete('rem_1'), false)
  assert.equal(stub.calls[0].url, '/api/reminders/delete')
  assert.equal(stub.calls[0].init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(stub.calls[0].init?.body)), { id: 'rem_1' })
})

test('testNotify 返回响应 json，网络错误返回默认失败文案', async (t) => {
  const success = setupFetch(() => jsonResponse({ ok: true, message: '系统通知已发送' }))
  t.after(success.restore)
  const api = new ReminderApi()
  assert.deepEqual(await api.testNotify(), { ok: true, message: '系统通知已发送' })
  assert.equal(success.calls[0].url, '/api/reminders/test-notify')
  success.restore()

  const failed = setupFetch(() => { throw new Error('offline') })
  t.after(failed.restore)
  assert.deepEqual(await api.testNotify(), { ok: false, message: '请求失败' })
})

test('所有方法在 fetch 失败时安全回退', async (t) => {
  const stub = setupFetch(() => { throw new Error('offline') })
  t.after(stub.restore)
  const api = new ReminderApi()

  assert.deepEqual(await api.getGatewayStatus(), { ok: false, hasGateway: false, platforms: [] })
  assert.deepEqual(await api.getList(), [])
  assert.equal(await api.save({ title: 'x' }), null)
  assert.equal(await api.toggleComplete('rem_1'), null)
  assert.equal(await api.snooze('rem_1', 15), null)
  assert.equal(await api.delete('rem_1'), false)
  assert.deepEqual(await api.testNotify(), { ok: false, message: '请求失败' })
})
