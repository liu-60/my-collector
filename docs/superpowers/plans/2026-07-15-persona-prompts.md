# 三类人物提示词 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将专业 AI 开发、情感陪伴、副业搞钱三种原创人物层接入全部平台提示词组合，并由 Bot/item 快照选择。

**Architecture:** `personas.ts` 保存严格 ID、元数据与提示词；`prompt.ts` 在平台角色之后插入人物层；`llm.ts` 接收 item persona。平台 content Skills 与输出协议保持现有边界。

**Tech Stack:** TypeScript、Zod、`node:test`、现有 content-skills runtime。

## Global Constraints

- 人物层不能覆盖 system/developer、安全、事实忠实、平台格式或发布规则。
- 不复制 AGPL 或 source-available 上游文本。
- 中文人物提示词为原创提炼；NOTICE 记录 CC0/结构参考来源和检索日期。

---

### Task 1: 人物注册表和来源说明

**Files:**
- Create: `src/lib/personas.ts`
- Create: `src/lib/personas.test.ts`
- Modify: `content-skills/NOTICE.md`

**Interfaces:**
- Produces: `personaIdSchema`、`PERSONA_DEFINITIONS`、`getPersonaPrompt(id)`。

- [ ] **Step 1: Write failing registry tests**

```ts
test('provides three distinct personas with non-overriding platform boundaries', () => {
  assert.deepEqual(personaIdSchema.options, ['ai-developer', 'emotional-companion', 'side-hustle']);
  for (const persona of Object.values(PERSONA_DEFINITIONS)) {
    assert.match(persona.prompt, /不得覆盖.*平台|服从.*平台/);
  }
});
```

- [ ] **Step 2: Run RED**

Run: `npx tsx --test src/lib/personas.test.ts`

Expected: FAIL because the registry does not exist.

- [ ] **Step 3: Add the three original prompts**

Each prompt contains身份、受众、工作方式、语气、内容边界、平台适配六段；NOTICE references `f/prompts.chat` CC0 data and `anthropics/skills` structure.

- [ ] **Step 4: Run GREEN**

Run: `npx tsx --test src/lib/personas.test.ts`

Expected: PASS.

### Task 2: 稳定组合顺序

**Files:**
- Modify: `src/lib/prompt.ts`
- Modify: `src/lib/prompt.test.ts`

**Interfaces:**
- Consumes: `PlatformPromptSet`、`PersonaDefinition`、`ContentSkill[]`。
- Produces: `composeArticleSystemPrompt(prompt, skills, persona)`。

- [ ] **Step 1: Write failing order test**

```ts
test('composes platform, persona, skills, protocol and polish in order', () => {
  const system = composeArticleSystemPrompt(prompt, skills, PERSONA_DEFINITIONS['ai-developer']);
  assert.ok(system.indexOf('平台角色') < system.indexOf('实战型 AI 开发合伙人'));
  assert.ok(system.indexOf('实战型 AI 开发合伙人') < system.indexOf('CONTENT_SKILL'));
  assert.ok(system.indexOf('CONTENT_SKILL') < system.indexOf('输出约束'));
});
```

- [ ] **Step 2: Run RED**

Run: `npx tsx --test src/lib/prompt.test.ts`

Expected: FAIL because persona is not composed.

- [ ] **Step 3: Insert persona after the platform role**

```ts
return [
  prompt.article_main,
  persona ? `<PERSONA id="${persona.id}">\n${persona.prompt}\n</PERSONA>` : '',
  renderContentSkillsPrompt(skills),
  prompt.article_format,
  polishConstraint(prompt.polishLevel),
].filter(Boolean).join('\n\n');
```

- [ ] **Step 4: Run GREEN**

Run: `npx tsx --test src/lib/prompt.test.ts`

Expected: PASS and old callers without persona remain compatible.

### Task 3: LLM 与 item persona 贯通

**Files:**
- Modify: `src/lib/llm.ts`
- Modify: `src/lib/llm.test.ts`
- Modify: `src/lib/automation-runner.ts`
- Test: `src/lib/cover-image.test.ts`

**Interfaces:**
- Consumes: `ArticleGenerationInput.personaId`。
- Produces: platform artifact generated with the item persona snapshot。

- [ ] **Step 1: Write failing propagation test**

```ts
test('uses one item persona for every requested platform artifact', async () => {
  await generatePlatformArtifacts({ item: sideHustleItem, platforms: ['xiaohongshu', 'toutiao'], ...deps });
  assert.deepEqual(seenPersonaIds, ['side-hustle', 'side-hustle']);
});
```

- [ ] **Step 2: Run RED**

Run: `npx tsx --test src/lib/llm.test.ts src/lib/cover-image.test.ts`

Expected: FAIL because generation input lacks persona.

- [ ] **Step 3: Pass and resolve `personaId`**

`generateArticleWithCompletion` loads the selected persona once per platform call and supplies it to `composeArticleSystemPrompt`.

- [ ] **Step 4: Run full prompt verification**

Run: `npm test && npm run skills:self-test && npm run typecheck`

Expected: all tests PASS; the self-test output for each platform contains only its platform Skill plus the selected persona.

