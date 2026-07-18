# Task 2 报告：提示词组装器

## 变更

- 新增 `src/lib/prompt-composition.ts`：唯一的组合器入口 `composePromptComposition` 与异步解析入口 `resolvePromptComposition`。
- 固定组装顺序为：平台主模块 → 人格 → 非空配方补充指令 → 调用方传入顺序的 Skills → 平台输出协议与润色约束。
- `repairPrompt` 只取目标平台的 `article_repair`，不混入人格、配方或 Skill。
- 组合器只消费 Prompt Studio 库、人格、平台和已加载 Skills；不读取或返回 Bot token/chat ID。
- 新增 `src/lib/prompt-composition.test.ts`，覆盖固定顺序、空配方跳过、真实 Skill 解析与输出格式。
- 未修改 `src/lib/prompt.ts`：保留旧读取接口，避免它与 `prompt-studio.ts` 形成运行时循环；后续 LLM/API 接入组合器即可统一新路径。

## TDD 证据

- 首次运行：`node --import tsx --test src/lib/prompt-composition.test.ts` 因缺少 `prompt-composition` 模块失败。
- 为 `resolvePromptComposition` 先移除导出后新增测试，再运行，因缺少该导出失败；随后恢复最小实现。

## 验证

- 通过：`node --import tsx --test src/lib/prompt-composition.test.ts src/lib/prompt.test.ts`（13/13）。
- `npm run typecheck` 当前未通过，原因是并行 Task 3 已新增但尚未实现的 `article-quality` 与其新增的 `GeneratedArticle` 质量字段；Task 2 文件本身未报告类型错误。

## 风险

- `resolvePromptComposition` 依赖现有内容 Skills 目录可读取；这与既有 `loadPlatformContentSkills` 行为一致。
- 全局 typecheck 应在 Task 3 完成后由主流程复跑。

## 对抗审查修复（二次）

- `composePromptComposition` 现在先校验完整的 Studio 库、人格、平台和 persona-platform recipe；缺失或非法库会带上人格与平台上下文报错，不再暴露 `TypeError`。
- 调用方传入的 Skills 必须与 recipe 的 Skill 集合精确一致，必须支持目标平台，不能重复；随后按 `priority`、`id` 复制排序，保证相同配置有稳定输出。
- 多个输出格式的 Skills 现在显式失败，不再静默采用第一个 Skill 的格式。
- 新增逆序输入稳定排序、recipe 不一致、平台不兼容、格式冲突、缺失 recipe 覆盖；定向测试已通过 17/17。
- 二次 `npm run typecheck` 未通过仅因并行 Task 4 尚未创建的 `prompt-studio` API route 及其测试；本任务的 `delete` 类型错误已修复。
