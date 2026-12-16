/**
 * Web API 路由注册（供 Client 侧日历视图与数据交互调用）。
 * 增加：环境依赖检测（自动检测宿主是否已装配 dsh-message-gateway 及其支持的渠道）。
 * @module dsh-smart-reminder/host/routes
 */

import type { ReminderStore } from './store.ts'
import { sendSystemNotification, type NotificationOptions } from './notifier.ts'
import { generateIcalString } from '../core/ical.ts'

export interface ReminderRequestLike {
  on(event: 'data', listener: (chunk: Buffer) => void): unknown
  on(event: 'end', listener: () => void): unknown
}

export interface ReminderResponseLike {
  writeHead(status: number, headers?: Record<string, string>): unknown
  end(body?: string): unknown
}

export interface ReminderRouteDeps {
  webServer?: {
    register(route: {
      kind: 'exact'
      path: string
      handler: (req: ReminderRequestLike, res: ReminderResponseLike) => void | Promise<void>
    }): () => void
  }
  tools?: { get(name: string): unknown }
}

export interface ReminderRouteOptions {
  notify?: (options: NotificationOptions) => Promise<boolean>
}

export function registerReminderRoutes(
  ctx: ReminderRouteDeps,
  store: ReminderStore,
  options: ReminderRouteOptions = {},
): () => void {
  const server = ctx.webServer
  if (!server) return () => {}
  const notify = options.notify ?? sendSystemNotification

  // 1. 获取环境能力状态（是否已安装并连接消息网关）
  const d0 = server.register({
    kind: 'exact',
    path: '/api/reminders/gateway-status',
    handler: async (_req, res) => {
      let hasGateway = false
      let platforms: string[] = []

      try {
        const sendTool = ctx.tools?.get('send_chat_message')
        if (sendTool) {
          hasGateway = true
          platforms = ['wecom-aibot', 'telegram', 'discord', 'email']
        }
      } catch {}

      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, hasGateway, platforms }))
    },
  })

  // 2. 获取所有提醒事项
  const d1 = server.register({
    kind: 'exact',
    path: '/api/reminders/list',
    handler: async (_req, res) => {
      const items = store.getAll()
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, items }))
    },
  })

  // 3. 创建或更新提醒事项
  const d2 = server.register({
    kind: 'exact',
    path: '/api/reminders/save',
    handler: async (req, res) => {
      try {
        let bodyStr = ''
        req.on('data', (c: Buffer) => { bodyStr += c.toString('utf-8') })
        req.on('end', () => {
          try {
            const body = JSON.parse(bodyStr || '{}')
            if (!body.title || !body.dueAt) {
              res.writeHead(400, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ ok: false, error: 'title and dueAt are required' }))
              return
            }

            let saved
            if (body.id) {
              saved = store.update(body.id, body)
            } else {
              saved = store.add(body)
            }
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: true, item: saved }))
          } catch (e) {
            res.writeHead(500, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: false, error: String(e) }))
          }
        })
      } catch (e) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(e) }))
      }
    },
  })

  // 4. 切换事项打勾完成状态 (Toggle Complete)
  const d3 = server.register({
    kind: 'exact',
    path: '/api/reminders/toggle-complete',
    handler: async (req, res) => {
      try {
        let bodyStr = ''
        req.on('data', (c: Buffer) => { bodyStr += c.toString('utf-8') })
        req.on('end', () => {
          const body = JSON.parse(bodyStr || '{}')
          if (!body.id) {
            res.writeHead(400, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: false, error: 'id is required' }))
            return
          }
          const item = store.toggleComplete(body.id)
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: !!item, item }))
        })
      } catch (e) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(e) }))
      }
    },
  })

  // 5. 一键推迟 (Snooze)
  const d4 = server.register({
    kind: 'exact',
    path: '/api/reminders/snooze',
    handler: async (req, res) => {
      try {
        let bodyStr = ''
        req.on('data', (c: Buffer) => { bodyStr += c.toString('utf-8') })
        req.on('end', () => {
          const body = JSON.parse(bodyStr || '{}')
          if (!body.id) {
            res.writeHead(400, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: false, error: 'id is required' }))
            return
          }
          const minutes = Number(body.minutes || 15)
          const item = store.snooze(body.id, minutes)
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: !!item, item }))
        })
      } catch (e) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(e) }))
      }
    },
  })

  // 6. 删除提醒事项
  const d5 = server.register({
    kind: 'exact',
    path: '/api/reminders/delete',
    handler: async (req, res) => {
      try {
        let bodyStr = ''
        req.on('data', (c: Buffer) => { bodyStr += c.toString('utf-8') })
        req.on('end', () => {
          try {
            const body = JSON.parse(bodyStr || '{}')
            if (!body.id) {
              res.writeHead(400, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ ok: false, error: 'id is required' }))
              return
            }
            const success = store.delete(body.id)
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: true, deleted: success }))
          } catch (e) {
            res.writeHead(500, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: false, error: String(e) }))
          }
        })
      } catch (e) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: String(e) }))
      }
    },
  })

  // 7. 导出标准 .ics 日历文件
  const d6 = server.register({
    kind: 'exact',
    path: '/api/reminders/export.ics',
    handler: async (_req, res) => {
      const items = store.getAll()
      const ics = generateIcalString(items)
      res.writeHead(200, {
        'content-type': 'text/calendar; charset=utf-8',
        'content-disposition': 'attachment; filename="dsh-reminders.ics"',
      })
      res.end(ics)
    },
  })

  // 8. 测试系统弹窗通知
  const d7 = server.register({
    kind: 'exact',
    path: '/api/reminders/test-notify',
    handler: async (_req, res) => {
      const ok = await notify({
        title: '⏰ DSH 智能提醒',
        message: '📌 事项： 开研发周会',
      })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok, message: ok ? '系统通知已发送' : '通知发送失败' }))
    },
  })

  return () => {
    d0()
    d1()
    d2()
    d3()
    d4()
    d5()
    d6()
    d7()
  }
}
