# Prompt Studio Task 1 对抗审查

## 范围与证据

- 仅审查 Task 1 指定的库、测试、Bot 摘要实现及实现报告。
- 复跑：`node --import tsx --test src/lib/prompt-studio.test.ts src/lib/telegram-bots.test.ts`，17/17 通过。
- 额外 schema 探针：将 `personas["ai-developer"].id` 改为 `"side-hustle"` 后，`promptStudioLibrarySchema.safeParse()` 返回 `success: true`。

## 发现

### Important — 人格字典键与人格 ID 可以不一致，绕过了路由身份约束

- 位置：[src/lib/prompt-studio.ts](../../src/lib/prompt-studio.ts) 第 50-71 行，尤其第 52 行与第 55-70 行。
- 证据：`personas` 的 record 键会校验为合法 persona ID，值中的 `id` 也会单独校验为合法 persona ID，但 schema 没有验证两者相等。因此 API 提交的库可以把 `personas["ai-developer"]` 替换成 `{ id: "side-hustle", ... }`，并仍通过第 126 行的解析和第 112 行的持久化。
- 影响：Bot 路由使用不可编辑的 `personaId`；后续组装器如果按该 key 取人格模块，内容是错误人格，但元数据/预览仍可能显示 value.id，形成路由与内容身份不一致。此类错误会被持久化，且没有恢复路径。
- 建议：在 `promptStudioLibrarySchema.superRefine` 中遍历 `library.personas`，对每个 `[key, persona]` 断言 `persona.id === key`；补充一个拒绝该错配的回归测试。

## 通过项

- 迁移：旧平台提示词会复制为每个人格-平台 recipe，且不会就地改动默认对象（第 129-140 行）。
- 兼容性：保存前会遍历所有 recipe 并调用平台 Skill 加载器校验（第 102-113 行），测试已覆盖跨平台 Skill 拒绝。
- 凭证隔离：公开摘要显式构造字段（`src/lib/telegram-bots.ts` 第 96-103 行），不返回 token、tokenEnv 或 allowedChatIds；对应序列化测试存在（`src/lib/prompt-studio.test.ts` 第 41-59 行）。
- Bot 配置 schema 仍保持严格模式、平台与聊天 ID 去重校验，未见回归。

## 结论

**暂不建议进入 Task 2。** 先修复上述 Important 身份一致性校验并补回归测试；其他已审查项符合 Task 1 计划。
