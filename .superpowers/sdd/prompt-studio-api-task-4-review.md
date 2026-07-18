# Prompt Studio API Task 4 对抗审查

## 结论

**需要修复后再交付。** 本次只读审查未发现 Telegram token、tokenEnv 或 allowedChatIds 经 API 返回的路径；草稿预览也没有 Redis 写入路径，且先校验 Bot 与平台归属。发现 1 个会持久化坏配置的 P1，以及 2 个错误语义/竞态问题。

## Findings

### P1：重复 Skill ID 可通过 PUT 写入 Redis，之后生成阶段才失败

- 证据：`src/lib/prompt-studio.ts:21-24` 的 `skillIds` 仅校验单个 ID 格式，未拒绝重复值；`src/lib/prompt-studio.ts:112-123` 在写 Redis 前调用 Skill 加载校验，但 `src/lib/content-skills.ts:85-97` 使用 `Set` 去重，因此同一 Skill 的重复配置被静默接受。真正的重复检查位于 `src/lib/prompt-composition.ts:128-132`，仅在后续组装/生成时触发。
- 复现：默认库中将 `ai-developer:wechat` 的 `skillIds` 设为 `["wechat-gzh-compatible-article", "wechat-gzh-compatible-article"]`，`promptStudioLibrarySchema.safeParse(...)` 返回 `true`；随后该人格/平台生成会因重复 Skill 抛错。
- 影响：保存接口报告成功但把工作台与发布链置于不可用状态；也绕过了 Task 4 所承诺的非法 Skills 拒绝边界。
- 建议：在 `promptRecipeSchema.skillIds` 加重复检测（或在 `setPromptStudioLibrary` 校验原数组长度与去重后长度一致），并补一条 PUT 拒绝重复 Skill、`setLibrary` 未被调用的测试。

### P2：服务端/依赖故障被统一返回 400，且可能回显内部错误

- 证据：`src/app/api/prompt-studio/route.ts:57-60` 将 Redis 写入、Skill 目录读取等所有异常映射为 400，并由 `messageForError`（`route.ts:94-95`）直接返回原始异常文本；`src/app/api/prompt-studio/preview/route.ts:41-59` 对 Redis、Telegram 配置、Skill 读取和组装异常同样统一返回 400。
- 影响：客户端无法区分无效请求与服务不可用，原始文件路径/配置诊断可能暴露给非管理员调用方。当前 token 本身没有进入错误文本的直接证据，但不应把底层错误作为公开 API 文案。
- 建议：将 Zod/领域输入错误保留为 400，Redis/文件系统/绑定加载异常返回 500 或 503 并使用固定中文错误；详细 cause 仅记录服务端日志。补 Redis/加载失败的 5xx 测试。

### P2：全量 PUT 无版本条件，两个编辑器可静默互相覆盖

- 证据：`src/app/api/prompt-studio/route.ts:53-60` 接收完整 library 后直接 `setLibrary`，没有 `revision`、`updatedAt`、ETag 或 compare-and-set 条件；`src/lib/prompt-studio.ts:121-123` 是无条件 Redis `SET`。
- 影响：设计中存在“未保存修改保护”，但只能防止同一浏览器切换；双标签页/多用户仍会发生最后写入者覆盖，且 API 不会提示冲突。
- 建议：给库增加 revision（或使用 Redis WATCH/MULTI）并让 PUT 携带 expectedRevision；冲突返回 409。若 v1 明确限定单管理员使用，也应在交付说明中声明这个约束。

## 通过项

- GET 仅使用 `listPublicBotBindings`（`route.ts:44-48`）；其公开结构在 `src/lib/telegram-bots.ts:96-102` 中仅含 key、expectedBotId、personaId、platforms。路由测试 `route.test.ts:37-44` 明确断言 token、tokenEnv、allowedChatIds 不返回。
- 外层 PUT 与 preview body 均为 `.strict()`（`route.ts:15-17`、`preview/route.ts:16-20`），多余字段被 400 拒绝。
- preview 在读取/使用草稿前验证 Bot 存在及平台归属（`preview/route.ts:42-55`）；草稿只传给 `resolveComposition`，无 set 调用。测试 `route.test.ts:67-99` 覆盖了“不读取持久库”的草稿路径。
- `setPromptStudioLibrary` 在 Redis `SET` 前完成所有 Skill 存在性/平台兼容性加载校验（`prompt-studio.ts:112-122`），因此未知 Skill 与不支持当前平台的 Skill 不会部分落库。

## 审查执行

- `node --import tsx --test src/app/api/prompt-studio/route.test.ts`：4 passed, 0 failed。
- 对 `promptStudioLibrarySchema` 做了只读探针：缺人格、缺平台均被拒绝；重复 Skill ID 被接受（上述 P1）。
