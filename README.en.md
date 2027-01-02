# dsh-smart-reminder: Smart Calendar Reminder & Schedule Assistant

Universal calendar reminder, lunar calendar dashboard, and to-do checklist plugin for DSH Web GUI.

[Documentación en Español](./README.es.md) | [中文说明文档](./README.md)

## UI Preview

### 1. Fullscreen Calendar Dashboard & To-Do Workflow
![Calendar Dashboard Preview](./docs/screenshot.svg)

### 2. Feature Architecture
![Feature Overview](./docs/features.svg)

---

## Key Features

1. **Natural Language Quick Add Bar**:
   - ⚡ Prominently featured top single-line input. Type naturally (e.g. "Team sync tomorrow 10am", "Submit report Friday 5pm", "Check oven in 30 mins") and hit Enter to immediately create a task with extracted title and precise due time!
2. **Automated Recurring Tasks**:
   - 🔂 Supports Daily, Weekly, and Monthly cycles. Checking off a task as completed automatically rolls forward and schedules the next recurring instance without manual entry.
3. **Seamless Sidebar Navigation**: Sits in the "Workspaces" row, immediately left of the search icon and in line with the official search / view / add buttons; matches the official 28px (wide) and 36px (collapsed rail) circular icon specs, with a styled hover tooltip.
4. **Native Desktop Banners**:
   - 🔔 Deeply integrated with macOS native notification center banners paired with the crisp 'Glass' chime.
   - 🪟 Full Windows 10/11 Toast Notification support (`scenario="reminder"` + `Priority=High`), providing instant popup banners and sound alerts even when Focus Assist (Priority Only) is active.
3. **Drag & Drop Rescheduling**:
   - 🖱️ Directly click and drag any reminder card from the right list and drop it onto any calendar date cell to reschedule instantly!
4. **In-Place Reminder Editing**:
   - ✏️ Click the edit button on any reminder card to modify title, time, repeat rules, push platforms, and notes with one click.
5. **Native DSH Web Locale Sync**:
   - Automatically and reactively follows DSH Web language settings (English, Spanish, Chinese) across all titles, buttons, tips, and date formats.
6. **Interactive Checklist & Status Filtering**:
   - Checkbox completion with animated strikethrough.
   - Quick status capsules (`All` / `Pending` / `Completed`) and instant search query filter.
7. **Priority-first day view**: today's pending reminders are ordered high → medium → low, ties by due time, with completed items grouped at the bottom.
8. **Message Gateway Ecosystem Integration**:
   - Seamlessly detects and links with [`dsh-message-gateway`](https://www.npmjs.com/package/dsh-message-gateway) to push notifications to **WeCom AI Bot**, **Telegram**, **Discord**, or **Email**.
   - 🔴 High (Urgent) / 🟡 Medium / 🟢 Low priority color indicators.
9. **One-Click Snooze & 5-Second Undo**:
   - Postpone tasks by `+15m` or `+1h` with one tap.
   - Deletion includes a 5-second Undo toast to prevent accidental actions.
10. **Offline Missed Reminder Catch-up**:
   - Detects overdue tasks **immediately at startup** after sleep or shutdown, presents a catch-up banner with one-click "complete all"; caught-up items are not notified again individually.
11. **RFC 5545 iCal (.ics) Calendar Export**:
    - Export standard `.ics` calendar files directly compatible with Apple Calendar, Google Calendar, and Outlook.
12. **Full Keyboard Navigation**:
    - `Esc`: Close modal or overlay;
    - `Cmd/Ctrl + K`: Quickly open new reminder dialog;
    - `← / →`: Switch between months.

## Agent Tools

AI can manage reminders in this plugin directly. The plugin registers `set_reminder / list_reminders / update_reminder / cancel_reminder / complete_reminder / snooze_reminder` and adds a system-prompt section identifying 「智能提醒日历」: when you say “remind me…”, “call me tomorrow at 9”, “show my reminders” or “cancel/snooze/complete that reminder”, the model uses these tools to write into the Smart Reminder Calendar instead of only replying or creating a system cron task by mistake.

- `set_reminder(title, dueTime, description?, repeat?, pushPlatform?, pushTarget?, priority?, notifySystem?)`: Create a reminder or recurring series in the Smart Reminder Calendar; `priority` is high/medium/low (default medium) and `notifySystem` controls the native system notification (default true). `dueTime` prefers an explicit local time `YYYY-MM-DD HH:mm` (default Asia/Shanghai) and also accepts natural phrases such as `30分钟后`, `明早9点`, `tomorrow 3pm`. Unparseable or past times return a clear error instead of silently creating a wrong reminder.
- `list_reminders(type?: "upcoming" | "history" | "all", priority?: "high" | "medium" | "low", sort?: "time" | "priority")`: Query reminders and return IDs for follow-up actions; filter by priority, and `sort: "priority"` orders high → medium → low with due time ascending inside each level.
- `update_reminder(id, title?, dueTime?, description?, repeat?, pushPlatform?, pushTarget?, priority?, notifySystem?)`: Edit an existing reminder in place while keeping its original ID and creation time; only supplied fields change. `dueTime` accepts an explicit local time or natural phrases such as `30分钟后` and must be in the future. `pushPlatform: "none"` clears push settings; changing a completed item to a future time reactivates it as pending; `priority` accepts high/medium/low and `notifySystem` toggles native system notifications.
- `complete_reminder(id)`: Mark tasks as completed or revert them.
- `snooze_reminder(id, minutes?)`: Postpone reminders.
- `cancel_reminder(id)`: Cancel and remove reminders.

## Development & tests

```sh
npm ci
npm run typecheck
npm test
```

`npm test` builds first (including the `lib/types` declarations), then runs 93 tests with Node's built-in test runner: quick-parser, lunar calendar / holidays, iCal, ReminderStore, routes (fake webServer + fake notify), the 6 agent tools, scheduler due / catch-up, client api and i18n, package exports + bundle smoke. Tests use a temp dir and a fixed `TZ=Asia/Shanghai`; real reminder data is never touched. CI: `.github/workflows/test.yml`.


## License

MIT
