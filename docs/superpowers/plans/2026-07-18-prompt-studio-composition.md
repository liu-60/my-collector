# 提示词工作台与分层组装 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付一个以只读 Bot 路由为入口、可编辑人格/平台/Skills/配方、可预览最终提示词并对生成文章自动评分和低分重写一次的提示词工作台。

**Architecture:** 新增 `PromptStudioLibrary` 作为 Redis 中可编辑的版本化库；`prompt-composition.ts` 为 preview 与 LLM 生成共用的唯一组装器。Bot binding 仅由环境配置读取并转换为无敏感摘要。文章生成在解析标签后运行确定性结构质量评分，低于阈值时用同一组合系统提示词与评分反馈重写一次，再持久化最终评分。

**Tech Stack:** Next.js App Router、React、Ant Design、TypeScript、Zod、Redis、node:test。

## Global Constraints

- Bot token、聊天 ID 与 Bot→人格→平台映射不由 UI 编辑，也不得从 API 返回。
- X 和小红书草稿同步维持禁用，不改录制或发布路径。
- 任务运行时只使用入队时的 `personaId` 和 `targetPublishPlatforms` 快照。
- 组合顺序固定为：平台主模块 → 人格模块 → 配方补充指令 → 已排序 Skills → 平台输出协议与润色约束；修复提示词只使用平台修复模块。
- 所有新增运行时逻辑必须先有失败测试；不新增未经需求支持的通用规则图或 Bot 配置编辑器。
- 验收遵循根测试、TypeScript、content-factory 测试、自动化自测和 CLI dry-run；不将 dry-run 当成真实平台发布成功。

---

## 文件结构

- Create: `src/lib/prompt-studio.ts` — 版本化库、迁移、Bot 摘要、Redis 读写与配方校验。
- Create: `src/lib/prompt-composition.ts` — 稳定的系统提示词与修复提示词组装、预览元数据。
- Create: `src/lib/article-quality.ts` — 平台输出结构质量评分与质量反馈。
- Create: `src/lib/prompt-studio.test.ts`、`src/lib/prompt-composition.test.ts`、`src/lib/article-quality.test.ts`。
- Modify: `src/lib/llm.ts`、`src/lib/automation-runner.ts`、`src/lib/types.ts` — 接入组合器、低分重写、持久化评分。
- Modify: `src/lib/prompt.ts` — 保持旧接口但内部代理到工作台库。
- Create: `src/app/api/prompt-studio/route.ts`、`src/app/api/prompt-studio/preview/route.ts` 与测试。
- Modify: `src/components/prompts-client.tsx` — 重构为工作台；必要时拆出 `src/components/prompt-studio-preview.tsx`。
- Modify: `src/components/dashboard-client.tsx` — 显示平台生成质量分及重写次数。
- Create: `scripts/prompt-studio-self-test.ts` — 无外部 LLM 的确定性组装与质量门自测。
- Modify: `package.json`、相关测试与 `docs`。

### Task 1: 版本化工作台库与只读 Bot 摘要

**Files:**

- Create: `src/lib/prompt-studio.ts`
- Test: `src/lib/prompt-studio.test.ts`
- Modify: `src/lib/telegram-bots.ts`

**Consumes:** `DEFAULT_PLATFORM_PROMPTS`、`PERSONA_DEFINITIONS`、`loadPlatformContentSkills`、`TelegramBotBinding`。

**Produces:** `getPromptStudioLibrary()`、`setPromptStudioLibrary()`、`getPromptRecipe()`、`listPublicBotBindings()`。

- [ ] **Step 1: 写入迁移与配方校验的失败测试**

```ts
test("migrates v1 platform prompts into persona platform recipes", async () => {
  await withFakeRedis(new Map([["collector:platform-prompt-library:v1", JSON.stringify(DEFAULT_PLATFORM_PROMPTS)]]), async () => {
    const library = await getPromptStudioLibrary();
    assert.deepEqual(library.recipes["ai-developer:wechat"].skillIds, ["wechat-gzh-compatible-article"]);
    assert.equal(library.personas["ai-developer"].id, "ai-developer");
  });
});

test("rejects recipe skills that do not support its platform", async () => {
  const library = createDefaultPromptStudioLibrary();
  library.recipes["ai-developer:wechat"] = { skillIds: ["xiaohongshu-mobile-note"], instruction: "" };
  await assert.rejects(() => setPromptStudioLibrary(library), /xiaohongshu-mobile-note.*wechat/);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --import tsx --test src/lib/prompt-studio.test.ts`

Expected: FAIL because `getPromptStudioLibrary` and `createDefaultPromptStudioLibrary` do not exist.

- [ ] **Step 3: 实现最小的 schema、默认库、迁移与 Redis 读写**

```ts
export const promptRecipeSchema = z.object({
  skillIds: z.array(skillIdSchema).default([]),
  instruction: z.string().max(2_000).default(""),
}).strict();

export function recipeKey(personaId: PersonaId, platformId: PlatformId) {
  return `${personaId}:${platformId}`;
}

export function createDefaultPromptStudioLibrary(): PromptStudioLibrary {
  return {
    schemaVersion: 1,
    personas: structuredClone(PERSONA_DEFINITIONS),
    platforms: stripSkillIds(DEFAULT_PLATFORM_PROMPTS),
    recipes: Object.fromEntries(personaIdSchema.options.flatMap((personaId) =>
      platformIdSchema.options.map((platformId) => [recipeKey(personaId, platformId), {
        skillIds: [...DEFAULT_PLATFORM_PROMPTS[platformId].skillIds], instruction: "",
      }]),
    )),
  };
}
```

`setPromptStudioLibrary` 必须遍历每个 recipe 并调用 `loadPlatformContentSkills({ platform, skillIds })` 进行兼容性验证；保存键为 `collector:prompt-studio-library:v1`。`listPublicBotBindings()` 仅映射 key、expectedBotId、personaId、platforms。

- [ ] **Step 4: 运行库测试确认通过**

Run: `node --import tsx --test src/lib/prompt-studio.test.ts`

Expected: PASS，且测试中序列化的 Bot 摘要不含 `token`。

### Task 2: 实现唯一提示词组合器

**Files:**

- Create: `src/lib/prompt-composition.ts`
- Test: `src/lib/prompt-composition.test.ts`
- Modify: `src/lib/prompt.ts`

**Consumes:** `PromptStudioLibrary`、`ContentSkill`、`renderContentSkillsPrompt`。

**Produces:** `composePromptComposition(input)` 与 `resolvePromptComposition(personaId, platformId)`。

- [ ] **Step 1: 写入顺序、修复隔离和输出格式的失败测试**

```ts
test("composes platform persona recipe skills and format in the fixed order", async () => {
  const result = composePromptComposition({ library, personaId: "ai-developer", platformId: "wechat", skills });
  assert.ok(result.systemPrompt.indexOf("PLATFORM") < result.systemPrompt.indexOf("PERSONA"));
  assert.ok(result.systemPrompt.indexOf("PERSONA") < result.systemPrompt.indexOf("RECIPE"));
  assert.ok(result.systemPrompt.indexOf("RECIPE") < result.systemPrompt.indexOf("CONTENT_SKILL"));
  assert.ok(result.systemPrompt.indexOf("CONTENT_SKILL") < result.systemPrompt.indexOf("FORMAT"));
  assert.equal(result.repairPrompt, library.platforms.wechat.article_repair);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --import tsx --test src/lib/prompt-composition.test.ts`

Expected: FAIL because `composePromptComposition` does not exist.

- [ ] **Step 3: 实现组合器与旧 prompt 兼容适配器**

```ts
export function composePromptComposition(input: PromptCompositionInput): PromptComposition {
  const platform = input.library.platforms[input.platformId];
  const persona = input.library.personas[input.personaId];
  const recipe = getPromptRecipe(input.library, input.personaId, input.platformId);
  const modules = [
    module("platform-main", input.platformId, "平台主模块", platform.article_main),
    module("persona", persona.id, persona.name, persona.prompt),
    ...(recipe.instruction.trim() ? [module("recipe", recipeKey(input.personaId, input.platformId), "组合补充指令", recipe.instruction)] : []),
    ...skillModules(input.skills),
    module("platform-format", input.platformId, "平台输出协议", `${platform.article_format}\n\n润色程度：${platform.polishLevel}`),
  ];
  return { systemPrompt: modules.map(({ content }) => content).join("\n\n"), repairPrompt: platform.article_repair, modules, outputFormat: inferOutputFormat(input.skills, input.platformId) };
}
```

`prompt.ts` 保留 `getPlatformPrompt`、`getPromptLibrary` 等旧导出，但改为从工作台库投影；旧调用者不再自行拼接 persona 与 Skills。

- [ ] **Step 4: 运行组合和旧提示词回归测试**

Run: `node --import tsx --test src/lib/prompt-composition.test.ts src/lib/prompt.test.ts`

Expected: PASS，旧平台提示词测试继续通过。

### Task 3: 质量评分与低分重写一次

**Files:**

- Create: `src/lib/article-quality.ts`
- Test: `src/lib/article-quality.test.ts`
- Modify: `src/lib/llm.ts`
- Modify: `src/lib/types.ts`
- Modify: `src/lib/automation-runner.ts`
- Test: `src/lib/llm.test.ts`

**Consumes:** `PromptComposition`、`GeneratedArticle`、平台 output format。

**Produces:** `evaluateArticleQuality()`、`qualityScore`、`qualityIssues`、`qualityRevisionCount`。

- [ ] **Step 1: 写入质量规则与低分重写的失败测试**

```ts
test("scores tag leakage and missing structure below the quality threshold", () => {
  const report = evaluateArticleQuality({ platform: "wechat", contentFormat: "markdown", markdown: "<ARTICLE>作为 AI 我不能</ARTICLE>" });
  assert.ok(report.score < 80);
  assert.ok(report.issues.some((issue) => issue.code === "tag-leakage"));
});

test("revises a low quality generated article once and persists the improved score", async () => {
  const result = await generateArticleWithCompletion(input, async () => responses.shift()!);
  assert.equal(result.qualityRevisionCount, 1);
  assert.ok(result.qualityScore >= 80);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --import tsx --test src/lib/article-quality.test.ts src/lib/llm.test.ts`

Expected: FAIL because quality report fields and quality evaluator do not exist.

- [ ] **Step 3: 实现确定性结构评分与一次重写**

```ts
export function evaluateArticleQuality(input: QualityInput): ArticleQualityReport {
  const issues: ArticleQualityIssue[] = [];
  const content = input.markdown.trim();
  if (!content) issues.push(issue("empty", "正文为空"));
  if (/<\/?(?:ARTICLE|IMAGE_PROMPT)>/i.test(content)) issues.push(issue("tag-leakage", "正文残留输出协议标签"));
  if (/作为(?:一个)?AI|作为语言模型/i.test(content)) issues.push(issue("meta-language", "正文出现模型自述"));
  if (input.contentFormat === "markdown" && !/^#\s+.+/m.test(content)) issues.push(issue("missing-title", "缺少一级标题"));
  if (requiresSections(input.platform, content) && (content.match(/^#{2,3}\s+/gm)?.length || 0) < 2) issues.push(issue("weak-structure", "长文缺少足够的小标题"));
  return { score: Math.max(0, 100 - issues.reduce((sum, item) => sum + item.penalty, 0)), issues };
}
```

在 `generateArticleWithCompletion` 中首次解析后评分；低于 `80` 时调用一次完整 `composition.systemPrompt`，用户消息同时携带来源、草稿和结构问题；再次解析并评分，使用第二次结果，无论第二次分数是否超过阈值都不再循环。`GeneratedArticle` 和 `PlatformArtifact` 持久化分数、问题和重写次数。评分只衡量结构、协议和明显低质信号，不宣称能够证明事实真实性。

- [ ] **Step 4: 运行质量与生成回归测试**

Run: `node --import tsx --test src/lib/article-quality.test.ts src/lib/llm.test.ts src/lib/types.test.ts`

Expected: PASS，低分样本恰好重写一次，高分样本不额外调用 completion。

### Task 4: Prompt Studio API 与预览安全边界

**Files:**

- Create: `src/app/api/prompt-studio/route.ts`
- Create: `src/app/api/prompt-studio/preview/route.ts`
- Create: `src/app/api/prompt-studio/route.test.ts`

**Consumes:** `PromptStudioLibrary`、`listPublicBotBindings`、`resolvePromptComposition`。

**Produces:** 读取、保存和草稿预览 API。

- [ ] **Step 1: 写入 API 的失败测试**

```ts
test("studio GET exposes bot routing without token material", async () => {
  const response = await GET();
  const body = await response.json();
  assert.equal(JSON.stringify(body).includes("fixture-secret"), false);
  assert.deepEqual(body.bots[0], { key: "default", expectedBotId: 1, personaId: "ai-developer", platforms: ["wechat"] });
});

test("preview rejects a platform outside the selected bot route", async () => {
  const response = await previewPOST(jsonRequest({ botKey: "default", platformId: "x" }));
  assert.equal(response.status, 400);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --import tsx --test src/app/api/prompt-studio/route.test.ts`

Expected: FAIL because the routes do not exist.

- [ ] **Step 3: 实现 GET、PUT 和 preview POST**

```ts
export async function POST(request: Request) {
  const { botKey, platformId, library: draftLibrary } = previewSchema.parse(await request.json());
  const bot = (await listPublicBotBindings()).find((entry) => entry.key === botKey);
  if (!bot || !bot.platforms.includes(platformId)) return NextResponse.json({ error: "该平台不属于所选机器人" }, { status: 400 });
  const library = draftLibrary ? await validatePromptStudioLibrary(draftLibrary) : await getPromptStudioLibrary();
  const composition = await resolvePromptComposition({ library, personaId: bot.personaId, platformId });
  return NextResponse.json({ composition, bot });
}
```

GET 只返回无敏感 Bot 摘要；PUT 只解析 `{ library }`，请求出现 bot/token/chat 字段会因 strict schema 拒绝；preview 草稿不写 Redis。

- [ ] **Step 4: 运行 API 与相关库测试**

Run: `node --import tsx --test src/app/api/prompt-studio/route.test.ts src/lib/prompt-studio.test.ts src/lib/prompt-composition.test.ts`

Expected: PASS，且草稿预览后 Redis 中库值保持不变。

### Task 5: 交付提示词工作台 UI 与质量可见性

**Files:**

- Modify: `src/components/prompts-client.tsx`
- Create: `src/components/prompt-studio-preview.tsx`
- Test: `src/components/prompt-studio-preview.test.tsx` 或提取纯函数测试 `src/lib/prompt-studio-ui.test.ts`
- Modify: `src/components/dashboard-client.tsx`
- Modify: `src/app/(console)/prompts/page.tsx`

**Consumes:** `/api/prompt-studio`、`/api/prompt-studio/preview`、`platformDefinitions`。

**Produces:** 可编辑工作台、实时预览、未保存保护、任务质量分展示。

- [ ] **Step 1: 写入纯 UI 状态与预览映射的失败测试**

```ts
test("available platforms are restricted to the selected bot", () => {
  assert.deepEqual(platformsForBot({ platforms: ["wechat", "toutiao"] }), ["wechat", "toutiao"]);
});

test("preview labels preserve composition module order", () => {
  assert.deepEqual(previewModuleLabels(composition), ["平台主模块", "人格", "组合补充指令", "Skill", "平台输出协议"]);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --import tsx --test src/lib/prompt-studio-ui.test.ts`

Expected: FAIL because the UI mapping helpers do not exist.

- [ ] **Step 3: 重构 prompts 页面为工作台**

实现以下可观察交互：

```tsx
<Select value={selectedBotKey} options={bots.map((bot) => ({
  value: bot.key,
  label: `${bot.key} · ${personaLabel(bot.personaId)} · ${bot.platforms.length} 平台`,
}))} />
<Segmented value={selectedPlatformId} options={selectedBot.platforms.map(platformOption)} />
<Collapse items={[personaEditor, platformEditor, recipeEditor]} />
<PromptStudioPreview composition={preview} loading={previewLoading} />
```

使用一个本地 `draftLibrary` 承载编辑，比较保存后的库来决定“保存”按钮状态；在 `beforeunload` 和 Bot/平台切换时保护未保存更改。预览请求做 250ms debounce；错误保留在预览栏，不覆盖用户草稿。Skills 多选只显示当前平台兼容项，列表显示 priority 和来源链接。Dashboard 平台产物处新增“质量 N/100”“已重写一次”标签，并在问题存在时显示 tooltip。

- [ ] **Step 4: 运行 UI 纯函数测试和类型检查**

Run: `node --import tsx --test src/lib/prompt-studio-ui.test.ts && npm run typecheck`

Expected: PASS；页面不依赖 token、chat ID 或完整 binding。

### Task 6: 自动化接入、自测脚本与完整验证

**Files:**

- Modify: `src/lib/automation-runner.ts`
- Create: `scripts/prompt-studio-self-test.ts`
- Modify: `package.json`
- Modify: `src/lib/automation-runner.test.ts` 或现有生成相关测试文件

**Consumes:** `resolvePromptComposition`、质量报告、任务快照。

**Produces:** `npm run prompt-studio:self-test`，并保证真实 automation 使用新组合器与质量字段。

- [ ] **Step 1: 写入任务快照到组合器的失败测试**

```ts
test("every target platform resolves composition using the item persona snapshot", async () => {
  await generatePlatformArtifacts({ item: sideHustleItem, platforms: ["wechat", "toutiao"], generateArticle });
  assert.deepEqual(seen.map((entry) => entry.personaId), ["side-hustle", "side-hustle"]);
  assert.ok(seen.every((entry) => entry.qualityScore >= 80));
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --import tsx --test src/lib/cover-image.test.ts`

Expected: FAIL because generated artifacts do not expose quality fields.

- [ ] **Step 3: 接入运行时并添加自测脚本**

`automation-runner` 继续传入 item 快照；生成后把 `qualityScore`、`qualityIssues`、`qualityRevisionCount` 写到对应平台 artifact。`scripts/prompt-studio-self-test.ts` 使用固定的低分首稿和合格二稿调用 `generateArticleWithCompletion`，断言：

```ts
assert.equal(result.qualityRevisionCount, 1);
assert.ok(result.qualityScore >= 80);
assert.match(composition.systemPrompt, /<PERSONA id="ai-developer">/);
console.log(`Prompt studio self-test passed: quality=${result.qualityScore}, revisions=${result.qualityRevisionCount}`);
```

在 `package.json` 添加：

```json
"prompt-studio:self-test": "tsx scripts/prompt-studio-self-test.ts"
```

- [ ] **Step 4: 执行完整验证**

Run:

```powershell
npm run prompt-studio:self-test
npm test
npm run typecheck
npm --prefix content-factory test
npm run automation:self-test
npm --prefix content-factory run collector:publish -- --dir C:\Users\Administrator\Desktop\main-doc\<self-test-item>\platforms\toutiao --platform toutiao --dry-run
git diff --check
git -C content-factory diff --check
```

Expected: 所有测试通过；自测报告含质量分与重写次数；自动化自测仍达到 `pending_publish`；dry-run 返回 `COLLECTOR_PUBLISH_RESULT` 成功。真实平台发布、二维码确认与未录制 UI 路径不在这组命令的成功断言中。

## Plan Self-Review

- Spec coverage: Task 1 覆盖库、迁移和只读 Bot；Task 2 覆盖统一组装；Task 3 覆盖质量评分与调整；Task 4 覆盖安全 API；Task 5 覆盖工作台交互和质量可见性；Task 6 覆盖自动化与真实触发路径的可验证部分。
- Placeholder scan: 无 TBD、TODO、"适当处理" 或未定义接口；所有新导出在对应任务中给出名称和职责。
- Type consistency: `PromptStudioLibrary` 由 Task 1 产生，Task 2/4/5 使用；`PromptComposition` 由 Task 2 产生，Task 3/4/6 使用；质量字段由 Task 3 定义并由 Task 5/6 消费。
