# 多机器人、人物身份与 X/小红书同步设计

## 目标与任务拆分

本次工作拆为三个可独立验收、通过任务快照衔接的子项目：

1. 修复 Ltool 的小红书登录状态与桥接启动问题；为 X、小红书提供有持久化证据的草稿同步结果。
2. 把单 Telegram Bot 接收器改为单进程多 Bot 接收器；消息进入哪个 Bot，就固化该 Bot 绑定的平台和人物身份，并只通过原 Bot 回调。
3. 从成熟、活跃、许可清晰的上游提炼三种原创中文人物身份，使人物层与现有六个平台提示词正交组合。

不新建分支；保留 `content-factory/Ltool/recordings/baijiahao-cover.edge.js` 与 `baijiahao-cover.codegen.js` 的用户改动，不并行运行共享 Edge Profile 的发布流程。

## 方案比较与选择

### Ltool 登录与草稿

- 方案 A：继续使用通用 Composer，以打开创作页作为成功。改动最少，但会继续产生假草稿 URL，拒绝采用。
- 方案 B：复用普通浏览器 Cookie。涉及浏览器加密数据库、Profile 锁和敏感数据迁移，风险高，拒绝采用。
- 方案 C（采用）：统一 CLI/launcher 端口与平台注册表，在 Ltool 独立 Profile 中验证登录；为 X、小红书建立专用 Composer Adapter，只有收到平台保存证据才返回草稿结果。

X 官方没有稳定的单草稿 URL，因此结果返回 `draftEntryUrl=https://x.com/compose/post`、平台草稿列表入口和保存证据，不伪造草稿 ID。小红书只在保存后页面 URL 或保存响应出现稳定笔记 ID 时返回 `draftUrl`；否则明确失败。

### Telegram 多机器人

- 方案 A（采用）：一个 receiver 进程并发长轮询多个 Bot，所有 item 仍进入同一个自动化队列和全局发布锁。结构最小，也符合共享 Edge Profile 必须串行。
- 方案 B：每 Bot 一个进程。offset 简单，但启动停止、重复实例和日志更难管理。
- 方案 C：Redis/UI 动态管理 token。会扩大密钥管理和权限范围，本次不需要。

配置只声明 Bot key、token 来源、人物身份和平台列表；token 保存在环境变量或 gitignored 的本机 secrets 文件中，绝不进入 Redis、item、日志或 API 响应。

### 人物提示词

- 方案 A：把三套人物文本复制进六个平台，形成 18 份提示词。容易漂移，拒绝采用。
- 方案 B（采用）：保留现有平台提示词，新增人物层，在运行时按 `平台角色 → 人物身份 → 内容 Skills → 输出协议 → 润色约束` 组合。
- 方案 C：把人物身份做成平台 content-skill。会把“人物是谁”和“如何处理内容”混为一层，拒绝采用。

人物素材主要参考 `f/prompts.chat` 的 CC0 prompt 数据，结构参考 `anthropics/skills`；中文文本为原创提炼，NOTICE 固定来源和采用方式。

## 数据模型与配置

`CollectorItem` 新增兼容字段：

```ts
telegramBotKey: string;
telegramBotId: number;
telegramBotUsername: string;
telegramUpdateId: number;
targetPublishPlatforms: PlatformId[];
personaId: "ai-developer" | "emotional-companion" | "side-hustle";
```

旧 item 默认 `telegramBotKey="default"`、Bot ID/update ID 为 `0`、平台快照为空、人物为 `ai-developer`。处理旧 item 时先取 `targetPublishPlatforms`，其次取已有 `platformArtifacts`，最后才回退全局配置，并把结果回写为快照。

默认机器人绑定：

| Bot | 人物 | 平台 |
|---|---|---|
| `ai-developer`（现有 Bot） | 专业 AI 开发 | `x,xiaohongshu` |
| `emotional-companion` | 情感陪伴 | `xiaohongshu,wechat` |
| `side-hustle` | 副业搞钱 | `xiaohongshu,toutiao,baijiahao` |

环境可通过 `TELEGRAM_BOTS_CONFIG` 覆盖映射。新 Bot token 从 `TELEGRAM_BOT_SECRETS_FILE` 或对应环境变量读取；现有 Bot 继续兼容 `TELEGRAM_BOT_TOKEN`。

每个实际 Bot ID 使用独立 Redis 键：

```text
collector:telegram:bot:<botId>:last-update-id
collector:telegram:bot:<botId>:processed-updates
```

## 数据流

```text
Bot getMe
  -> 独立 offset/dedup 轮询
  -> URL 入库并固化 bot/persona/platforms
  -> 串行自动化队列
  -> 每个平台用同一 persona 生成独立产物
  -> 仅发布 item 快照里的平台
  -> QR/成功/部分成功/失败均由原 Bot 回调
```

在收件后修改全局设置或 Bot 映射，不影响已经入队的任务。

## 错误处理与安全

- 配置拒绝重复 Bot key、重复实际 Bot ID、缺失 token、空平台、未知平台或未知人物。
- 一个 Bot 的轮询错误只进入自身退避，不终止其他 Bot。
- 回调找不到历史 Bot key 时明确记录失败，禁止静默换用默认 Bot，避免跨 Bot 泄露。
- X/小红书没有保存证据时返回失败；通用创作入口不能作为 `draftUrl`。
- 登录必须发生在 Ltool Profile；状态输出区分“扩展未连接”和“平台未登录”。
- 多平台发布继续串行，禁止多个流程争用同一 Edge Profile。

## 验收

- `ltool status` 与 launcher 默认连接同一端口；`--platform xiaohongshu|x|all` 打开正确登录页。
- 小红书登录探测基于平台会话证据，不再仅检查任意 Cookie；CLI 不返回假草稿 URL。
- 同一文档可通过 CLI 同步到 X、小红书；每个平台返回真实保存证据和可用草稿入口/地址。
- 两个新 Bot 创建成功，`getMe` 身份与配置一致；三个 Bot 的 offset/dedup、平台快照、人物和回调完全隔离。
- 三个人物层都能与六个平台组合，且不能覆盖平台输出协议与事实忠实规则。
- 单测、类型检查、content-factory 测试、CLI dry-run、真实状态/草稿验证与 `git diff --check` 通过；无法自动越过的登录/验证码作为外部阻塞单独报告。

