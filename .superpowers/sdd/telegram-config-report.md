# Telegram Bot 配置 Task 1 实现报告

## 范围

- 新增严格的多 Bot 配置解析、token 解析与公开元数据投影。
- 支持环境变量优先、gitignored JSON secrets 文件回退。
- 支持旧 `TELEGRAM_BOT_TOKEN` 单 Bot 配置。
- 未改接收器、item、发布或回调逻辑；未读取 `.env.local` 和 `.runtime` 中的真实 token。

## TDD 证据

### RED 1：模块尚不存在

命令：

```text
npx tsx --test src/lib/telegram-bots.test.ts
```

结果：退出码 `1`，`ERR_MODULE_NOT_FOUND` 指向 `src/lib/telegram-bots`，符合预期。

### GREEN 1：配置与校验

同一命令结果：`9` tests，`9` pass，`0` fail。

### RED 2：真实 secrets JSON 文件路径

补充真实临时文件用例并暂时移除 JSON 文本解析后重跑，结果：退出码 `1`；唯一失败为 `reads token values from the configured gitignored JSON secrets file`，错误为 secrets 文件不是 token map，符合预期。

### GREEN 2：恢复最小 JSON 解析

同一命令结果：`10` tests，`10` pass，`0` fail。

### 类型检查

模块独立检查：

```text
npx tsc --noEmit --target ES2022 --module esnext --moduleResolution bundler --strict --skipLibCheck --esModuleInterop src/lib/telegram-bots.ts src/lib/telegram-bots.test.ts
```

结果：退出码 `0`，无输出。

全仓 `npm run typecheck` 当时被并行中的 item snapshot RED 测试阻断：错误仅涉及 `items.test.ts` / `types.test.ts` 已引用、生产 schema 尚未落盘的字段；没有 `telegram-bots` 错误。应在共享任务集成完成后由主代理重跑。

## 文件

- `src/lib/telegram-bots.ts`
- `src/lib/telegram-bots.test.ts`
- `.env.example`

## 自审

- 配置 schema 为 strict；拒绝多余字段、重复 key、重复平台、空平台、未知人物/平台和非法 tokenEnv。
- token 只存在于运行时 binding；`publicTelegramBotBinding` 显式挑选安全字段，不使用对象展开。
- 环境 token 优先于 secrets 文件；错误消息只包含 Bot key、tokenEnv 和文件路径，不回显 token 或 secrets 内容。
- `getTelegramBotBinding` 对未知 key 明确失败，不回退默认 Bot。
- 未增加依赖、未触碰用户现有修改、未提交 Git。
