# dsh-smart-reminder 智能提醒与农历日历助手

DSH Web GUI 通用智能提醒、农历日历看板与待办清单助手插件。

[English Documentation](./README.en.md) | [Documentación en Español](./README.es.md)

## 界面预览 (UI Preview)

### 1. 全屏日历看板与待办流转 (Calendar Dashboard)
![日历看板与待办流转预览图](./docs/screenshot.svg)

### 2. 核心功能特性总览 (Feature Overview)
![核心功能特性图解](./docs/features.svg)

---

## 功能特性

1. **顶部常驻闪电速记栏 (Natural Language Quick Add)**：
   - ⚡ 顶部常驻单行极简速记输入栏，支持纯自然语言输入（如「明早10点研发周会」、「周五下午5点交周报」、「30分钟后看烤箱」或「tomorrow 3pm review」），敲 Enter 瞬间智能提取标题与精确时间完成待办创建，零多余点击！
2. **周期循环提醒与自动顺延流转 (Recurring Tasks)**：
   - 🔂 支持每天、每周、每月等周期循环；清单中点击打勾完成当前事项时，系统自动顺延计算并无缝生成下一个周期的待办事项，无需重复手工录入。
3. **左侧导航专属入口**：内嵌于侧边栏「工作区」行、紧贴搜索图标左侧，与官方的搜索 / 视图 / 添加图标排成一行；宽栏与收起态分别对齐官方 28px / 36px 圆形图标规格，悬停带样式化提示。
4. **系统原生桌面通知**：
   - 🔔 深度打通 macOS 原生系统通知横幅，精准伴随清脆玻璃提示音（Glass），锁屏与后台全场景准时弹出。
   - 🪟 深度打通 Windows 10/11 原生 Toast 强提醒通知（`scenario="reminder"` + `Priority=High`），即使在「专注助手 / 仅优先通知」环境下也能在屏幕右下角即时浮现弹窗卡片并播放提醒音效。
3. **拖拽改期 (Drag & Drop)**：
   - 🖱️ 支持鼠标直接按住右侧日程卡片，拖拽至左侧日历任意日期格释放，瞬间将事项改期至目标日期！
4. **快捷原位编辑 (In-Place Edit)**：
   - ✏️ 事项卡片提供编辑按钮，点击唤出预填表单，可随时修改标题、时间点、推送渠道、优先级与备注。
5. **深度国际化 (中 / 英 / 西)**：
   - 完美适配 **中文 (zh)**、**英语 (en)**、**西班牙语 (es)**，100% 自动实时跟随 DSH Web 当前语言环境，零闪烁。
   - 节日自适应：中文展示完整农历与民俗节气；英西展示公共法定节日（圣诞、万圣、元旦等）。
6. **待办 Checklist 打勾与状态筛选**：
   - 支持圆角复选框一键打勾完成与自动划线归档。
   - 顶部提供 `全部` / `待办` / `已完成` 快速胶囊筛选。
   - 🔍 即时关键词搜索，支持实时匹配标题与备注。
7. **日视图优先级排序**：当天待办按高优 → 普通 → 低优排列，同级按时间先后，已完成事项统一沉底，重要事项不再被靠前的普通任务压到列表下方。
8. **消息网关插件生态联动**：
   - 自动检测并联动 [`dsh-message-gateway`](https://www.npmjs.com/package/dsh-message-gateway) 插件。
   - 支持一键配置 **企业微信 (WeCom)**、**Telegram**、**Discord** 或 **邮件** 协同推送，未安装时提供友好引导。
9. **一键推迟（Snooze）与 5秒撤销（Undo）**：
   - 事项卡片支持快捷一键 `+15m`、`+1h` 延后重新提醒。
   - 删除事项后底部提供 5 秒一键撤销（Undo），杜绝误触。
10. **离线漏发补发（Catch-up）**：
   - 电脑休眠/关机唤醒后**启动时立即**检测逾期并弹出汇总横幅，支持一键全部完成；补发过的条目不会再被轮询逐条重复通知。
11. **标准 iCal (.ics) 日历导出**：
    - 一键下载 `.ics` 文件，可直接双击导入 Apple 日历、Google Calendar 与 Outlook。
12. **全键盘快捷键**：
    - `Esc`：关闭看板或弹窗；
    - `Cmd/Ctrl + K`：呼出新建提醒；
    - `← / →`：快捷切换上月 / 下月。

## Agent 工具列表

AI 已能直接管理本插件里的提醒：插件注册了 `set_reminder / list_reminders / update_reminder / cancel_reminder / complete_reminder / snooze_reminder` 六个工具，并在系统提示中加入「智能提醒日历」定位说明——当你说「提醒我…」「明早 9 点叫我」「看看我有哪些提醒」「把周会提醒取消/推迟/打勾」时，AI 会用这些工具写入「智能提醒日历」，而不是只口头答应或误建系统定时任务。

- `set_reminder(title, dueTime, description?, repeat?, pushPlatform?, pushTarget?, priority?, notifySystem?)`: 在「智能提醒日历」中设定提醒与周期循环；`priority` 可设 high/medium/low（默认 medium），`notifySystem` 控制系统弹窗（默认 true）。`dueTime` 推荐明确的本地时间 `YYYY-MM-DD HH:mm`（默认 Asia/Shanghai），也支持 `30分钟后`、`明早9点`、`下周三下午3点`、`tomorrow 3pm` 等中英西自然语言；无法识别或已经过去的时间会明确报错而不会乱建提醒。
- `list_reminders(type?: "upcoming" | "history" | "all", priority?: "high" | "medium" | "low", sort?: "time" | "priority")`: 查询提醒（返回 ID 供后续操作）；可按优先级筛选，`sort: "priority"` 按高优→普通→低优（同级到期时间升序）排序。
- `update_reminder(id, title?, dueTime?, description?, repeat?, pushPlatform?, pushTarget?, priority?, notifySystem?)`: 原位修改已有提醒，保留原 ID 与创建时间；只改传入字段，`dueTime` 支持显式本地时间或 `30分钟后` 等自然语言且必须为未来时间；`pushPlatform: "none"` 清除推送；已完成事项改到未来时间后自动恢复待办；`priority` 可设 high/medium/low，`notifySystem` 可开/关系统弹窗。
- `complete_reminder(id)`: 智能体执行后自动打勾完成或恢复。
- `snooze_reminder(id, minutes?)`: 智能体根据对话推迟提醒。
- `cancel_reminder(id)`: 撤销取消指定提醒。

## 开发与测试

```sh
npm ci
npm run typecheck
npm test
```

`npm test` 先构建（含 `lib/types` 声明），再用 Node 内置 test runner 跑 93 个测试：quick-parser、农历 / 节假日、iCal、ReminderStore、routes（假 webServer + 假 notify）、6 个 Agent 工具、scheduler 到期 / 补发、client api 与 i18n、package exports + bundle 冒烟。测试用临时目录 + 固定 `TZ=Asia/Shanghai`，不读写真实提醒数据。CI：`.github/workflows/test.yml`。


## 开源协议

MIT
