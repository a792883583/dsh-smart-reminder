/**
 * 注册智能体 Agent 工具：set/list/update/cancel/complete/snooze_reminder。
 * 允许在企微或任意会话中通过自然语言直接管理提醒。
 * @module dsh-smart-reminder/host/tools
 */

import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ReminderStore } from './store.ts'
import type { ReminderItem } from '../core/types.ts'
import { parseQuickAdd } from '../core/quick-parser.ts'

export type ReminderToolsStore = Pick<ReminderStore, 'add' | 'getAll' | 'delete' | 'toggleComplete' | 'snooze' | 'update'>

export interface ReminderToolDeps {
  tools?: { register(definition: ToolDefinition): () => void }
  get?: (name: string) => unknown
}

interface SystemPromptLike {
  section(input: { name: string; order: number; text: string }): unknown
  getSectionOrder?: (name: string) => unknown
}

/** 模型可见的插件定位说明：明确「创建提醒」写进本插件的智能提醒日历，而不是只口头答应或误建系统定时任务。 */
export const REMINDER_GUIDANCE = [
  '## dsh-smart-reminder（「智能提醒日历」插件）',
  '用户说“提醒我…”“到点叫我”“别让我忘了…”“明早/今晚/每天…提醒我…”“查看/取消/推迟提醒”“提醒做完了”时，提醒应创建在 dsh-smart-reminder 的「智能提醒日历」中（侧边栏日历入口 / 智能提醒日历弹窗）。',
  '必须调用本插件注册的 set_reminder / list_reminders / update_reminder / cancel_reminder / complete_reminder / snooze_reminder 工具来操作；不要只口头答应，也不要用 cron_panel_*（那是系统定时任务）代替。只有用户明确要“定时任务 / 自动跑脚本 / 自动执行 AI”时才用 cron_panel_*；只有用户明确要求在对话里提醒且不需要进入提醒日历时才用内置 schedule_*。',
  '调用 set_reminder 时：title 写清要做的事；dueTime 优先传明确的本地时间 YYYY-MM-DD HH:mm（按当前日期和用户时区计算“明天/今晚/下周一”等，默认 Asia/Shanghai）；时间不明确先向用户确认；repeat 按频率设为 none/daily/weekly/monthly；priority 可设 high/medium/low（默认 medium）；notifySystem 控制系统弹窗（默认 true）；创建后用返回的实际时间和 id 向用户确认，并说明已加入「智能提醒日历」。',
  '“我有哪些提醒”用 list_reminders（可按 type 过滤，priority 可筛高/中/低，sort=priority 让高优先显示）；修改标题/时间/备注/优先级/系统通知/重复/推送等用 update_reminder（先用 list_reminders 取 id，不要取消重建）；取消用 cancel_reminder；推迟用 snooze_reminder；完成打勾用 complete_reminder。',
].join('\n')

const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 }
const priorityRank = (item: ReminderItem): number => PRIORITY_RANK[item.priority ?? 'medium'] ?? 1

function formatLocalDateTime(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 解析 set_reminder 的 dueTime：显式本地/带时区 ISO 优先，其余交给现有自然语言速记解析器（中英西）。 */
export function parseReminderDue(input: string, now: Date = new Date()): { dueAt: number; dueTimeStr: string } | null {
  const raw = input.trim()
  if (raw === '') return null
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const date = new Date(raw)
    return Number.isNaN(date.getTime()) ? null : { dueAt: date.getTime(), dueTimeStr: formatLocalDateTime(date) }
  }
  const exact = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)
  if (exact !== null) {
    const year = Number(exact[1]), month = Number(exact[2]), day = Number(exact[3])
    const hour = exact[4] === undefined ? 9 : Number(exact[4])
    const minute = exact[5] === undefined ? 0 : Number(exact[5])
    const second = exact[6] === undefined ? 0 : Number(exact[6])
    const date = new Date(year, month - 1, day, hour, minute, second)
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day || date.getHours() !== hour || date.getMinutes() !== minute) return null
    return { dueAt: date.getTime(), dueTimeStr: formatLocalDateTime(date) }
  }
  const parsed = parseQuickAdd(raw, now)
  // quick-parser 未命中时间时会默认给“明天 09:00”，这里必须确认确实识别到了时间词。
  if (parsed.dueAt === null || parsed.dueTimeStr === null || parsed.matchedTimeText === undefined) return null
  return { dueAt: parsed.dueAt, dueTimeStr: parsed.dueTimeStr }
}

export function registerReminderTools(ctx: ReminderToolDeps, store: ReminderToolsStore): () => void {
  const tools = ctx.tools
  if (!tools) return () => {}

  // 系统提示里的插件定位说明（旧 DSH 无 systemPrompt 时静默跳过）。
  const guidanceDisposers: Array<() => void> = []
  const systemPrompt = typeof ctx.get === 'function' ? (ctx.get('systemPrompt') as SystemPromptLike | undefined) : undefined
  if (systemPrompt !== undefined && typeof systemPrompt.section === 'function') {
    try {
      const order = typeof systemPrompt.getSectionOrder === 'function' ? systemPrompt.getSectionOrder('TOOL_SCHEDULE') : undefined
      const disposeGuidance = systemPrompt.section({ name: 'tool:dsh-smart-reminder', order: typeof order === 'number' ? order : 2500, text: REMINDER_GUIDANCE })
      if (typeof disposeGuidance === 'function') guidanceDisposers.push(disposeGuidance as () => void)
    } catch (error) {
      console.warn('[dsh-smart-reminder] guidance registration failed', error)
    }
  }

  // 1. set_reminder 工具
  const disposeSet = tools.register(defineTool({
    name: 'set_reminder',
    description: '在 DSH「智能提醒日历」(dsh-smart-reminder 插件) 中创建一个本机提醒/待办。用户说“提醒我…”“到点叫我”“别让我忘了”或要设置每天/每周/每月提醒时使用本工具；创建的提醒会立即出现在智能提醒日历里，并在到期时触发系统弹窗或推送。不要用它创建系统定时任务（那用 cron_panel_*）。',
    parameters: {
      title: {
        type: 'string',
        required: true,
        description: '提醒事项标题/内容（如：去开研发周会、提交周报、看烤箱）',
      },
      priority: {
        type: 'string',
        enum: ['high', 'medium', 'low'],
        description: '重要程度：high 高优 / medium 普通（默认） / low 低优',
      },
      notifySystem: {
        type: 'boolean',
        description: '是否开启系统原生弹窗通知（默认 true）',
      },
      dueTime: {
        type: 'string',
        required: true,
        description: '目标提醒时间。优先传明确的本地时间 YYYY-MM-DD HH:mm（如 2026-12-19 09:00，默认 Asia/Shanghai）；也支持 30分钟后 / 明早9点 / 下周三下午3点 / tomorrow 3pm 等自然语言。',
      },
      description: {
        type: 'string',
        description: '可选的详细备注或链接',
      },
      repeat: {
        type: 'string',
        enum: ['none', 'daily', 'weekly', 'monthly'],
        description: '循环周期：none 单次（默认）| daily 每天 | weekly 每周 | monthly 每月',
      },
      pushPlatform: {
        type: 'string',
        enum: ['wecom-aibot', 'telegram', 'discord', 'email', 'none'],
        description: '推送渠道：wecom-aibot（企业微信）| telegram | discord | email | none',
      },
      pushTarget: {
        type: 'string',
        description: '推送目标用户 ID / 群 ID / 邮箱地址',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
    },
    async execute(args: {
      title: string
      dueTime: string
      description?: string
      repeat?: 'none' | 'daily' | 'weekly' | 'monthly'
      pushPlatform?: 'wecom-aibot' | 'telegram' | 'discord' | 'email' | 'none'
      pushTarget?: string
      priority?: 'high' | 'medium' | 'low'
      notifySystem?: boolean
    }) {
      const title = String(args.title || '').trim()
      if (!title) return '错误：标题 title 不能为空'

      const now = new Date()
      const parsed = parseReminderDue(String(args.dueTime ?? ''), now)
      if (parsed === null) {
        return '错误：无法识别提醒时间 dueTime。请用明确的本地时间 YYYY-MM-DD HH:mm（例如 2026-12-19 09:00），或 30分钟后 / 明早9点 等说法。' 
      }
      if (parsed.dueAt <= now.getTime()) {
        return '错误：提醒时间必须晚于当前时间，请重新给出未来的 dueTime。'
      }
      const dueAt = parsed.dueAt
      const dueTimeStr = parsed.dueTimeStr

      const item = store.add({
        title,
        description: args.description || '',
        dueAt,
        dueTimeStr,
        repeat: args.repeat || 'none',
        pushPlatform: args.pushPlatform,
        pushTarget: args.pushTarget,
        priority: args.priority ?? 'medium',
        notifySystem: args.notifySystem ?? true,
      })

      return `⏰ 提醒已成功设定，已保存到「智能提醒日历」！\n- 事项：${item.title}\n- 提醒时间：${item.dueTimeStr}\n- 优先级：${item.priority ?? 'medium'}\n- 系统弹窗：${item.notifySystem ? '开启' : '关闭'}\n${item.pushPlatform ? `- 推送渠道：${item.pushPlatform} (${item.pushTarget || '当前会话'})\n` : ''}${item.repeat !== 'none' ? `- 循环：${item.repeat}\n` : ''}- 提醒 ID: ${item.id}`
    },
  }))

  // 2. list_reminders 工具
  const disposeList = tools.register(defineTool({
    name: 'list_reminders',
    description: '查看 DSH「智能提醒日历」(dsh-smart-reminder) 中的提醒事项列表。支持未来待触发 upcoming（默认）、历史归档 history、全部 all；返回 ID 可用于取消/完成/推迟。',
    parameters: {
      type: {
        type: 'string',
        enum: ['upcoming', 'history', 'all'],
        description: '查询类型：upcoming（未来待触发，默认）| history（历史已提醒）| all（全部）',
      },
      priority: {
        type: 'string',
        enum: ['high', 'medium', 'low'],
        description: '可选：只返回指定优先级的提醒',
      },
      sort: {
        type: 'string',
        enum: ['time', 'priority'],
        description: '排序方式：time（默认，按到期时间）| priority（高优→普通→低优，同级按到期时间）',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
    },
    async execute(args: { type?: 'upcoming' | 'history' | 'all'; priority?: 'high' | 'medium' | 'low'; sort?: 'time' | 'priority' }) {
      const type = args.type || 'upcoming'
      const all = store.getAll()
      let filtered = all
      if (type === 'upcoming') {
        filtered = all.filter((i) => i.status === 'pending').sort((a, b) => a.dueAt - b.dueAt)
      } else if (type === 'history') {
        filtered = all.filter((i) => i.status === 'done' || i.status === 'canceled').sort((a, b) => b.dueAt - a.dueAt)
      }
      if (args.priority !== undefined) {
        if (!['high', 'medium', 'low'].includes(args.priority)) return '错误：priority 必须是 high / medium / low。'
        filtered = filtered.filter((i) => (i.priority ?? 'medium') === args.priority)
      }
      if (args.sort !== undefined) {
        if (args.sort !== 'time' && args.sort !== 'priority') return '错误：sort 必须是 time / priority。'
        if (args.sort === 'priority') filtered = [...filtered].sort((a, b) => priorityRank(a) - priorityRank(b) || a.dueAt - b.dueAt)
      }

      if (filtered.length === 0) {
        return `当前没有相关的提醒事项记录 (${type})。`
      }

      const lines = filtered.slice(0, 20).map((item) => {
        const mark = item.status === 'pending' ? '⏳ 待提醒'
          : item.status === 'done' ? '🔔 已响铃'
          : item.status === 'completed' ? '✅ 已完成'
          : item.status === 'snoozed' ? '⏰ 已推迟'
          : '❌ 已取消'
        return `- [${mark}] ${item.dueTimeStr} | **${item.title}** (ID: ${item.id})`
      })

      return `📋 提醒事项列表 (${type}，共 ${filtered.length} 条)：\n` + lines.join('\n')
    },
  }))

  // 3. cancel_reminder 工具
  const disposeCancel = tools.register(defineTool({
    name: 'cancel_reminder',
    description: '从 DSH「智能提醒日历」(dsh-smart-reminder) 中撤销/删除指定提醒（先 list_reminders 获取 ID）。',
    parameters: {
      id: {
        type: 'string',
        required: true,
        description: '要撤销的提醒事项 ID（可通过 list_reminders 查看）',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
    },
    async execute(args: { id: string }) {
      const ok = store.delete(args.id)
      if (ok) return `✅ 提醒事项 ${args.id} 已成功取消。`
      return `❌ 未找到 ID 为 ${args.id} 的提醒事项。`
    },
  }))

  // 4. complete_reminder 工具（打勾完成）
  const disposeComplete = tools.register(defineTool({
    name: 'complete_reminder',
    description: '将 DSH「智能提醒日历」中的指定提醒标记为已完成（Checklist 打勾）；再次调用可恢复待办。',
    parameters: {
      id: {
        type: 'string',
        required: true,
        description: '要标记完成的提醒事项 ID（可通过 list_reminders 查看）',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
    },
    async execute(args: { id: string }) {
      const item = store.toggleComplete(args.id)
      if (!item) return `❌ 未找到 ID 为 ${args.id} 的提醒事项。`
      if (item.status === 'completed') return `✅ 提醒「${item.title}」已标记完成。`
      return `↩️ 提醒「${item.title}」已恢复为待办。`
    },
  }))

  // 5. snooze_reminder 工具（一键推迟）
  const disposeSnooze = tools.register(defineTool({
    name: 'snooze_reminder',
    description: '将 DSH「智能提醒日历」中的指定提醒推迟若干分钟，到新时间再次提醒。',
    parameters: {
      id: {
        type: 'string',
        required: true,
        description: '要推迟的提醒事项 ID（可通过 list_reminders 查看）',
      },
      minutes: {
        type: 'number',
        description: '推迟的分钟数（默认 15 分钟）',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
    },
    async execute(args: { id: string; minutes?: number }) {
      const minutes = Math.max(1, Number(args.minutes || 15))
      const item = store.snooze(args.id, minutes)
      if (!item) return `❌ 未找到 ID 为 ${args.id} 的提醒事项。`
      return `⏰ 提醒「${item.title}」已推迟 ${minutes} 分钟，新的提醒时间：${item.dueTimeStr}`
    },
  }))

  // 6. update_reminder 工具（原位修改，保留 ID）
  const disposeUpdate = tools.register(defineTool({
    name: 'update_reminder',
    description: '更新 DSH「智能提醒日历」(dsh-smart-reminder) 中已有提醒的标题、时间、备注、优先级、系统通知、重复周期或推送配置（先用 list_reminders 获取 ID）。仅修改传入字段，保留原 ID 与历史；时间必须是未来时间。',
    parameters: {
      id: { type: 'string', required: true, description: '要修改的提醒事项 ID（通过 list_reminders 获取）' },
      title: { type: 'string', description: '新的提醒标题' },
      dueTime: { type: 'string', description: '新的提醒时间：明确的本地时间 YYYY-MM-DD HH:mm，或 30分钟后 / 明早9点 等自然语言；必须晚于当前时间' },
      description: { type: 'string', description: '新的备注 / 详情' },
      priority: { type: 'string', enum: ['high', 'medium', 'low'], description: '新的重要程度：high 高优 / medium 普通 / low 低优' },
      notifySystem: { type: 'boolean', description: '是否开启系统原生弹窗通知' },
      repeat: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly'], description: '新的循环周期' },
      pushPlatform: { type: 'string', enum: ['wecom-aibot', 'telegram', 'discord', 'email', 'none'], description: '新的推送渠道；none 表示清除推送' },
      pushTarget: { type: 'string', description: '新的推送目标用户 / 群 / 邮箱；空字符串表示清除' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
    },
    async execute(args: {
      id: string
      title?: string
      dueTime?: string
      description?: string
      repeat?: 'none' | 'daily' | 'weekly' | 'monthly'
      pushPlatform?: 'wecom-aibot' | 'telegram' | 'discord' | 'email' | 'none'
      pushTarget?: string
      priority?: 'high' | 'medium' | 'low'
      notifySystem?: boolean
    }) {
      const id = String(args.id || '').trim()
      if (!id) return '错误：提醒事项 ID id 不能为空。'
      const existing = store.getAll().find((item) => item.id === id)
      if (existing === undefined) return `❌ 未找到 ID 为 ${id} 的提醒事项。`
      const patch: Partial<ReminderItem> = {}
      const fields: string[] = []
      if (args.title !== undefined) {
        const title = String(args.title).trim()
        if (!title) return '错误：标题 title 不能为空。'
        patch.title = title
        fields.push('标题')
      }
      if (args.description !== undefined) {
        patch.description = String(args.description)
        fields.push('备注')
      }
      if (args.priority !== undefined) {
        if (!['high', 'medium', 'low'].includes(args.priority)) return '错误：priority 必须为 high / medium / low。'
        patch.priority = args.priority
        fields.push('优先级')
      }
      if (args.notifySystem !== undefined) {
        if (typeof args.notifySystem !== 'boolean') return '错误：notifySystem 必须是布尔值。'
        patch.notifySystem = args.notifySystem
        fields.push('系统通知')
      }
      if (args.repeat !== undefined) {
        if (!['none', 'daily', 'weekly', 'monthly'].includes(args.repeat)) return '错误：repeat 必须为 none / daily / weekly / monthly。'
        patch.repeat = args.repeat
        fields.push('重复周期')
      }
      if (args.pushPlatform !== undefined) {
        if (!['wecom-aibot', 'telegram', 'discord', 'email', 'none'].includes(args.pushPlatform)) return '错误：pushPlatform 必须是 wecom-aibot / telegram / discord / email / none。'
        if (args.pushPlatform === 'none') {
          patch.pushPlatform = undefined
          patch.pushTarget = undefined
        } else {
          patch.pushPlatform = args.pushPlatform
        }
        fields.push('推送渠道')
      }
      if (args.pushTarget !== undefined && args.pushPlatform !== 'none') {
        patch.pushTarget = String(args.pushTarget).trim() || undefined
        fields.push('推送目标')
      }
      if (args.dueTime !== undefined) {
        const now = new Date()
        const parsed = parseReminderDue(String(args.dueTime), now)
        if (parsed === null) return '错误：无法识别提醒时间 dueTime。请用明确的本地时间 YYYY-MM-DD HH:mm，或 30分钟后 / 明早9点 等说法。'
        if (parsed.dueAt <= now.getTime()) return '错误：提醒时间必须晚于当前时间，请重新给出未来的 dueTime。'
        patch.dueAt = parsed.dueAt
        patch.dueTimeStr = parsed.dueTimeStr
        if (existing.status === 'completed') {
          patch.status = 'pending'
          patch.completedAt = undefined
        }
        fields.push('提醒时间')
      }
      if (fields.length === 0) return '错误：没有提供要修改的字段（title / dueTime / description / priority / notifySystem / repeat / pushPlatform / pushTarget）。'
      const updated = store.update(id, patch)
      if (updated === null) return `❌ 未找到 ID 为 ${id} 的提醒事项。`
      const extras = [`提醒时间：${updated.dueTimeStr}`]
      extras.push(`优先级：${updated.priority ?? 'medium'}`)
      extras.push(`系统通知：${updated.notifySystem ? '开启' : '关闭'}`)
      if (updated.repeat !== undefined && updated.repeat !== 'none') extras.push(`循环：${updated.repeat}`)
      if (updated.pushPlatform !== undefined) extras.push(`推送：${updated.pushPlatform}${updated.pushTarget ? ` (${updated.pushTarget})` : ''}`)
      return `✏️ 已更新提醒「${updated.title}」（${fields.join('、')}），保留原 ID：${updated.id}\n- ${extras.join('\n- ')}`
    },
  }))

  return () => {
    disposeSet()
    disposeList()
    disposeCancel()
    disposeComplete()
    disposeSnooze()
    disposeUpdate()
    for (const dispose of guidanceDisposers) {
      try { dispose() } catch {}
    }
  }
}
