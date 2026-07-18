# 机器人路由、人物身份与图文排版 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** 按机器人快照自动发布，并让三类人物生成的文字平台文章使用干净采集图和稳定公众号 HTML 排版。

**Architecture:** 保留现有 bot/persona 快照链路；采集模块负责图片准入，根项目文章格式化模块只负责复制和穿插图片，Ltool 在微信发布边界负责 Markdown 转 HTML 与清洗。

**Tech Stack:** TypeScript、Node.js、Sharp、Marked、sanitize-html、Zod、node:test。

## Global Constraints

- 当前分支直接实施，不新建分支。
- 不恢复 X/小红书草稿同步。
- 所有新行为先写失败测试，再写最小实现。
- 不输出或持久化 Telegram token。

---

### Task 1: 审核机器人路由与人物身份

**Files:** `src/lib/telegram-bots.ts`、`src/lib/telegram-receiver.ts`、`src/lib/items.ts`、`src/lib/publish-service.ts`、`src/lib/personas.ts` 及对应测试。

- [ ] 运行现有隔离、快照和原机器人回调测试。
- [ ] 修复任何缺失的 token 隔离、平台快照或 persona 贯穿问题。
- [ ] 更新人物来源 NOTICE，记录检索日期、许可证和“仅蒸馏原则”。

### Task 2: old 图片准入

**Files:** `src/lib/content.ts`、新建 `src/lib/content.test.ts`。

- [ ] 写下载后删除 `< 20 * 1024` 字节图片的失败测试。
- [ ] 写不可解码图片被删除、有效图片按原顺序返回的失败测试。
- [ ] 实现单图失败隔离与 Sharp 校验。
- [ ] 运行 `npx tsx --test src/lib/content.test.ts`。

### Task 3: 文章插图与公众号 HTML

**Files:** 新建 `src/lib/article-formatting.ts`、新建 `src/lib/article-formatting.test.ts`、修改 `src/lib/automation-runner.ts`；修改 `content-factory/Ltool/src/markdown.js`、`platform-specs.js` 及测试。

- [ ] 写长文平台按章节穿插相对图片的失败测试。
- [ ] 写公众号发布边界的 HTML 白名单、内联样式、无脚本和本地图片路径失败测试。
- [ ] 在 content-factory 安装 `marked` 与最新修复版 `sanitize-html`，实现微信专属确定性格式化。
- [ ] 把过滤后的 `captured.imagePaths` 传到每个平台生成器。
- [ ] 运行格式化、LLM、自动化相关测试。

### Task 4: 微信发布边界兼容

**Files:** `content-factory/Ltool/src/platform-specs.js`、`content-factory/Ltool/src/sync-doc.js` 及对应测试。

- [ ] 写只有微信替换 `article.html/content/text`、其他平台保持原 HTML 的失败测试。
- [ ] 验证 Markdown 本地图片被转为 data URI 后仍保留公众号样式并可交给图片上传阶段。
- [ ] 确保平台目录只有一个 Markdown 文档，避免 Ltool 重复发布。

### Task 5: 验证与审查

- [ ] 运行聚焦测试并确认 RED→GREEN。
- [ ] 运行 `npm test`、`npm run typecheck`、`npm run build`、`git diff --check`。
- [ ] 运行 content-factory 的文档解析测试和 dry-run。
- [ ] 多 Agent 对抗审查需求覆盖、安全、兼容和测试质量，修复 Critical/Important 问题。
