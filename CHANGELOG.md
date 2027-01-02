# Changelog

本文件记录 `dsh-smart-reminder` 的版本变更。格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.1.37] - 2027-01-02

### Added

- **`list_reminders` 支持优先级筛选与排序**：新增可选 `priority`（high/medium/low 过滤）与 `sort`（time 默认 / priority 高优→普通→低优，同级按到期时间升序）。`all` / `upcoming` / `history` 均可筛选；筛选与排序在现有最多 20 条输出前生效。
- **日历日视图高优置顶**：当天事项排序改为 pending 高优→普通→低优→同级时间升序，已完成事项统一沉底；搜索与状态过滤仍保留。
- 三语 README、Agent 工具列表与 guidance 同步；测试 92 → 93：覆盖优先级过滤、priority 排序顺序、默认未设优先级按 medium、已完成过滤/沉底、非法 priority/sort 枚举拒绝；typecheck / build / 93 项测试通过。
## [0.1.36] - 2027-01-01

### Added

- **AI 可完整设定优先级与系统通知**：`set_reminder` 新增可选 `priority`（high / medium / low，默认 medium）与 `notifySystem`（boolean，默认 true），写进 store 并在返回中明确显示；`update_reminder` 同样支持原位修改 `priority` / `notifySystem`（含校验；非法枚举/类型由 schema 拒绝），导出结果仍然保留原 ID。
- REMINDER_GUIDANCE 与三语 README 的 `set_reminder` / `update_reminder` 签名、参数说明同步；系统提示明确可设置优先级与系统弹窗开关。
- 测试 91 → 92：验证 `priority`/`notifySystem` 的创建与更新、默认值 medium/true、输出文本，以及非法 priority / notifySystem 的类型/枚举拒绝；typecheck / build / 92 项测试通过。
- **编辑表单显式展示系统弹窗开关**：新增「系统弹窗通知」复选框（三语标签），与 `notifySystem` 字段双向绑定，保存时随表单提交；此前该字段始终隐藏且无法在 UI 中修改。
- **DSH 0.4.0-rc.1 实测**：隔离环境使用 18 条优先级交错的假提醒，卡片左边框按 high 红 / medium 蓝 / low 绿正确显示；编辑第 2 条（`notifySystem=false`）时复选框为未勾选，点击后切换为已勾选；长列表真实滚轮 `scrollTop 0→1200→0`（max 1280）正常，`window.scrollY=0`、无未捕获异常。

## [0.1.35] - 2026-12-31

### Fixed

- **GitHub Actions 冻结锁文件失败**：0.1.33 移除 `dsh-client-runtime` 后未同步 `pnpm-lock.yaml`，导致 `pnpm install --frozen-lockfile` 在 CI 失败（历史 0.1.33 同样受影响）。用 pnpm 10 重新生成锁文件，并以 `--frozen-lockfile --lockfile-only` 验证通过；运行时代码与 0.1.34 完全一致。

## [0.1.34] - 2026-12-31

### Added

- **AI 工具 `update_reminder`**：对已有提醒原位修改标题、时间、备注、重复周期、推送平台/目标，保留原 ID 与 `createdAt`，无需取消重建。`dueTime` 支持显式本地时间或自然语言（`30分钟后` / `明早9点` 等），无效或过去时间明确报错且不写入；已完成事项改到未来时间后自动恢复为 `pending` 并清除 `completedAt`；`pushPlatform: "none"` 清除推送渠道与目标；未提供任何字段时明确报错。
- REMINDER_GUIDANCE、三语 README Agent 工具列表与说明同步为 6 个工具（增加“改期/改标题/改备注用 update_reminder，不要取消重建”指引）。
- 测试 88 → 91：新增注册 6 工具与 schema、原位修改/保留 ID/清推送/已完成恢复待办、无效 ID/无字段/空标题/非法时间/过去时间/非法枚举拒绝；typecheck / build / 91 项测试通过。

### Fixed

- **智能提醒日历长列表无法用真实滚轮滚动**：DSH 0.4.0-rc.1 实测 18 条假提醒列表 `scrollHeight=1684 / clientHeight=404`，真实滚轮 `scrollTop` 保持 0（程序化设置 `scrollTop=300` 才生效），疑似 DSH 侧栏滚动交接吞掉 wheel 事件。给 `.dsh-rem-overlay` 根节点添加原生 `wheel` 监听并 `stopPropagation()`；复测真实滚轮 `scrollTop 0→1280(max)→0`，底层 `window.scrollY=0`，无未捕获异常；截图确认卡片滚动正常。
- **DSH 0.4 界面实测**：隔离 DSH 0.4.0-rc.1 成功打开日历看板（18 条假提醒，6% 完成率），月份切换、筛选、卡片列表布局正常，无运行时异常。

## [0.1.32] - 2026-12-18

### Added

- **AI 明确知道提醒属于「智能提醒日历」**：通过 `systemPrompt.section` 注册 `tool:dsh-smart-reminder` 定位说明，告诉模型用户说“提醒我…/到点叫我/明早提醒/查看取消推迟提醒”时应调用本插件的 `set_reminder / list_reminders / cancel_reminder / complete_reminder / snooze_reminder`，不要只口头答应或用 `cron_panel_*` 误建系统定时任务；5 个工具的 description 同步标明插件与日历归属。
- 三语 README「Agent 工具列表」补充 AI 使用说明与时间格式说明；测试 84 → 88（新增 guidance 注册/释放、绝对/相对/ISO 时间与非法时间用例）。

### Fixed

- **`set_reminder` 传相对时间会被静默改成 10 分钟后**：原来只用 `Date.parse`，`30分钟后 / 明早9点` 等直接失败并回退到 `Date.now()+10min`。现在支持明确本地时间 `YYYY-MM-DD HH:mm`、带时区 ISO，以及复用 `parseQuickAdd` 解析中英西自然语言（必须确实识别到时间词）；无法解析或已过期直接返回错误且不写入，不再产生时间错误的提醒。
- 创建成功的返回文案明确说明「已保存到智能提醒日历」并带实际时间与 ID。
## [0.1.31] - 2026-12-18

### Fixed

- **离线漏发补发（Catch-up）实际不生效**：`start()` 用 3 秒计时器做补发，但 2 秒的轮询先把过期项逐个标成 done，补发检测永远找不到漏发项。现在启动时立即补发；补发后的项目标为 done，不再被轮询逐条重复通知（仍保留汇总横幅，点「全部完成」照常生成下一周期）。
- 新增回归测试（共 84 个测试，覆盖 start 顺序 / 不重复通知）。

## [0.1.30] - 2026-12-16

### Added

- 测试从 1 个 smoke 扩到 83 个（Node 内置 test runner）：quick-parser、lunar、ical、store、routes、tools、scheduler、client api / i18n 与 bundle 冒烟；`npm test` 一键先构建再测。
- 构建补生成 `lib/types` 声明（`tsconfig.build.json`），修复 package exports 的 types 目标缺失。
- README 三语新增「开发与测试」；新增 `.github/workflows/test.yml`（pnpm + Node 22）。

### Changed

- host 路由 / 工具 / scheduler 改为结构化依赖类型，支持注入 `now` / `notify`，去掉 `ctx as any`。默认行为不变。

## [0.1.29] - 2026-09-17

### Fixed

- **深色模式下侧边栏悬停提示不可见**：`dsh-rem-tip` 误用不存在的 `--dsw-alias-bg-elevated` → 回退为白底，而深色主题的 `--dsw-alias-label-primary` 是浅色，形成「白底 + 浅字」完全看不见。改用官方侧边栏 tooltip token **`--dsw-specific-tip`**（浅色 `#f5f6f7` / 深色 `#353638`）与 `--dsw-alias-label-primary` 正确配对渲染

## [0.1.28] - 2026-09-16

### Changed

- **入口位置迁移**：侧边栏入口从「消息平台」下方移到「工作区」行、**紧贴搜索图标左侧**，与官方的搜索/视图/添加图标排成一行，不再单独占一行
  - 宽栏对齐官方 `searchButton` 规格：28×28 圆形、`--dsw-alias-label-secondary` 色、hover 用 `--dsw-alias-interactive-bg-hover`
  - 侧边栏收起（rail）对齐官方规格：36×36 圆形、`--dsw-alias-label-primary` 色、18px 图标、下边距 12px
  - 宽栏 ↔ 收起 切换时按 `nextElementSibling` 每秒校验并按当前锚点重挂（rail 模式下官方不渲染 `searchSlot`，锚点会变）
- **新增悬停提示**：补上样式化 tooltip（portal 渲染到 `body`，绕开 `sectionHeader` 的 `overflow:hidden` 裁剪），与官方图标的提示观感一致；宽栏在按钮下方居中、收起态在按钮右侧垂直居中

### Fixed

- **中文数字时间无法识别**：`zhTimeMatch` 只匹配阿拉伯数字，导致「下午三点提醒我开会」中的「三点」无法解析，整句退回到兜底逻辑（明天 09:00）；「今天下午三点」则会算成 22:00
  - 现支持中文数字（三点 / 三点半 / 十点 / 十二点半 / 二十点 等），新增 `cnToInt()` 转换函数
  - 回归：`下午三点` → 今天 15:00、`下午三点半` → 今天 15:30、`晚上七点` → 19:00、`周五下午三点` → 本周五 15:00

## [0.1.24] - 2026-09-04

### Fixed

- **发布包补充 `cordis.patch.yml`，修复 dsh web 启动失败**：`package.json` 的 `files` 白名单缺少该文件导致其未随包发布，dsh web 加载 bundle overlay 时报 `ENOENT` 崩溃 —— npm 0.1.16 ~ 0.1.23 全部受影响，本版起修复

## [0.1.22] - 2026-09-03

### Fixed

- scheduler：修改未来 `dueAt` 时恢复 reminder 为 pending 状态

## [0.1.21] - 2026-09-03

- 原生系统横幅通知实测通过，三语文档更新

## [0.1.20] - 2026-09-03

### Fixed

- notify：还原与用户截图一致的 AppleScript 系统横幅通知

## [0.1.19] - 2026-09-03

- 专用 `DSHReminder.applet` 分发

## [0.1.18] - 2026-09-03

### Fixed

- i18n：推送标签映射修正；输入框 box-sizing 修复

## [0.1.17] - 2026-09-03

### Fixed

- i18n & 布局：语言直接绑定 dsh web 当前语言环境；频道布局样式修复

## [0.1.16] - 2026-09-03

### Added

- 快捷原位编辑：点击卡片弹出预填表单直接修改

## [0.1.15] - 2026-09-03

### Added

- 拖拽改期：跨日期拖放日程卡片；消息网关插件生态联动

## [0.1.14] - 2026-09-03

### Added

- 新建提醒弹窗支持可视化选择推送平台与目标

## [0.1.13] - 2026-09-03

- 到点自动弹出悬浮提醒卡 + 音频提示

## [0.1.12] - 2026-09-03

- 应用内悬浮提醒卡片 + 音频提醒

## [0.1.11] - 2026-09-03

- Web Notification 直发；Google Chrome 发送方挂钩

## [0.1.10] - 2026-09-03

- macOS 原生通知直发

## [0.1.9] - 2026-09-03

- Finder 前置对话框；实时音频提醒弹窗

## [0.1.7] - 2026-09-03

- 回滚至 v0.1.3 稳定逻辑并发布

## [0.1.6] - 2026-09-03

- 强化深色主题检测；布局打磨

## [0.1.5] - 2026-09-02

- 双模式横幅 + 前置对话框通知

## [0.1.4] - 2026-09-02

- 增强深色主题检测；布局修复

## [0.1.3] - 2026-09-02

- 自适应 980px 布局；日历行数动态适配

## [0.1.2] - 2026-09-02

- 多特性图解文档

## [0.1.1] - 2026-09-02

- 首个版本：日历看板 / 农历日历 / 待办清单 / 系统原生通知 / 多渠道提醒推送
