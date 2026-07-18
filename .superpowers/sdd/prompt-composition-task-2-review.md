# Task 2 对抗审查

## 结论

不建议直接验收。已执行 `node --import tsx --test src/lib/prompt-composition.test.ts src/lib/prompt.test.ts`，13/13 通过；但存在 1 个 Critical 和 2 个 Important，均会影响“唯一组装器”与可复现组装的核心承诺。

## Critical

- `src/lib/prompt-composition.ts:77-91` 新增了解析入口，但 `src/lib/llm.ts:85-103` 仍从旧的 `getPlatformPromptContext` / `composeArticleSystemPrompt` 读取 v1 平台库并自行拼接；同时 `src/lib/prompt.ts:180-230` 也没有按计划代理到 Prompt Studio。这样 UI/API 后续保存到 `collector:prompt-studio-library:v1` 的人格、配方和 Skill 选择不会进入实际文章生成，预览与线上结果会分叉。Task 2 计划要求旧接口兼容适配且运行时不再自行拼接，当前实现没有达成。应先消除 `prompt-studio.ts -> prompt.ts` 的循环依赖（例如抽取默认值/迁移工具），再让旧接口投影 Studio 库或让 LLM 直接调用 `resolvePromptComposition`，并增加“保存 Studio 配方后 LLM system prompt 命中该配方”的回归测试。

## Important

- `src/lib/prompt-composition.ts:53,60,73` 直接按调用者传入的 `skills` 顺序渲染并用第一个 Skill 决定 `outputFormat`。`resolvePromptComposition` 当前恰好经 `loadPlatformContentSkills` 得到 priority/id 排序且格式一致的数组，但公开的 `composePromptComposition` 并不强制这一前置条件：同一 recipe 传入不同排列会得到不同 system prompt，混入不同 `outputFormat` 时会静默选择第一个。这违背固定的“已排序 Skills”与可复现要求。应在 compose 内按 `priority`、`id` 复制排序，并验证所有 Skill 平台兼容、集合与 recipe `skillIds` 一致、输出格式唯一；补充逆序输入和混合格式失败测试。

- `src/lib/prompt-composition.ts:50-57,79-83` 假定 persona、platform 和 recipe 均完整存在。对运行时 JSON/草稿库等非法输入，缺失 recipe 会在 `recipe.instruction` 或 `recipe.skillIds` 处抛出非语义化 `TypeError`，无法提供可定位的校验错误；`composePromptComposition` 还可被直接传入与目标平台无关的 Skills。应在公开解析边界使用 Studio schema/`getPromptRecipe`，并对缺失或不匹配值抛出包含 persona/platform/skill id 的明确错误。API 层虽可补 Zod，但纯函数也需要保持该契约以免其他调用路径绕过。

## Minor

- `src/lib/prompt-composition.test.ts:28-43` 的“固定顺序”测试把 `second-skill` 排在 `first-skill` 之前，实际上把当前的调用者顺序固化成期望，无法覆盖计划要求的排序规则。应将 fixture 设为乱序且断言输出为 priority/id 的稳定顺序。

## 已确认项

- `src/lib/prompt-composition.ts:69-72` 的 repair prompt 仅使用目标平台 `article_repair`，未混入 persona、recipe 或 Skills，隔离符合设计。
- 当前导入方向 `prompt-composition -> prompt-studio -> prompt` 尚未形成 TypeScript 循环；风险来自后续将旧接口直接反向导入 Studio，修复时需先调整模块边界。
