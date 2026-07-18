# Prompt Studio Task 1 报告

## 实现范围

- 新增 `src/lib/prompt-studio.ts`：版本化 `schemaVersion: 1` 工作台库、默认库、旧 `collector:platform-prompt-library:v1` 迁移、Redis 读取/保存、按人格和平台读取 recipe，以及 Bot 只读摘要。
- 新增 `src/lib/prompt-studio.test.ts`：覆盖 v1 迁移、跨平台 Skill 拒绝、recipe 查询与 Bot 摘要脱敏。
- 修改 `src/lib/telegram-bots.ts` 与测试：公开 Bot 摘要只返回 `key`、`expectedBotId`、`personaId`、`platforms`；不返回 token、tokenEnv 或 allowedChatIds。

## TDD 记录

### RED

命令：

```powershell
node --import tsx --test src/lib/prompt-studio.test.ts
```

结果：失败（1 failed）。错误为 `ERR_MODULE_NOT_FOUND`，因为 `src/lib/prompt-studio` 尚未存在；这验证了测试在实现前无法通过。

### GREEN

命令：

```powershell
node --import tsx --test src/lib/prompt-studio.test.ts src/lib/telegram-bots.test.ts
npm run typecheck
```

结果：

- focused tests：17 passed，0 failed。
- TypeScript：`tsc --noEmit` 退出码 0。

## 约束核对

- Redis 保存键为 `collector:prompt-studio-library:v1`。
- `setPromptStudioLibrary()` 遍历全部人格/平台 recipe，并以 `loadPlatformContentSkills()` 校验 Skill 与平台兼容性。
- 新库未包含 Bot token、聊天 ID 或 Bot 路由配置；`listPublicBotBindings()` 只生成只读摘要。
- 未修改 X/小红书草稿禁用逻辑。
- 未修改任何既有脏文件，范围外的工作区变更保持原样。

## 风险与后续

- 旧平台库的迁移在读取时完成；首次成功保存新版库后才会持久化到新版键。这与现有提示词库的按需迁移行为一致。
- 本任务只提供库层与脱敏摘要，后续路由/UI 接入需继续使用 `listPublicBotBindings()`，不得直接序列化 `TelegramBotBinding`。

## 对抗审查修复（persona 身份一致性）

审查发现 `personas` 的字典键与其内部 `persona.id` 可不一致：两者各自满足枚举校验，仍可形成错误人格身份并被保存。

- 根因：`z.record(personaIdSchema, personaDefinitionSchema)` 只独立验证键和值，不比较二者。
- 回归测试 RED：将 `personas["ai-developer"].id` 改为 `"side-hustle"` 后，`setPromptStudioLibrary()` 未拒绝，测试按预期失败（`Missing expected rejection`）。
- 最小修复：在 `promptStudioLibrarySchema.superRefine` 中逐项要求 `persona.id === key`。
- 修复后命令：

```powershell
node --import tsx --test src/lib/prompt-studio.test.ts src/lib/telegram-bots.test.ts
```

结果：18 passed，0 failed。

补充：本次复跑 `npm run typecheck` 受工作区范围外的未完成 `article-quality`/`llm` 改动阻断；报错不涉及 Task 1 文件。初次 Task 1 交付时该命令曾通过。
