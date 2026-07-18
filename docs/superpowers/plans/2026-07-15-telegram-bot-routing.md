# Telegram 多机器人路由 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 三个 Telegram Bot 按 Bot 固化人物和平台，进入同一串行自动发布队列，并由原 Bot 回调。

**Architecture:** `telegram-bots.ts` 负责 secret/config 解析；receiver 为每个 Bot 建立独立 poll loop；item 保存 Bot/人物/平台快照；runner 和 publisher 只使用 item 快照。

**Tech Stack:** TypeScript、Zod、Redis、Telegram Bot API、`node:test`。

## Global Constraints

- token 只存在环境变量或 gitignored secrets 文件。
- 旧 `TELEGRAM_BOT_TOKEN` 与旧 item 可继续运行。
- 多 Bot 入口不得增加 Edge/Ltool 发布并发。
- 未知 Bot 回调不得回退到默认 token。

---

### Task 1: Bot 配置和 secrets

**Files:**
- Create: `src/lib/telegram-bots.ts`
- Test: `src/lib/telegram-bots.test.ts`
- Modify: `.env.example`

**Interfaces:**
- Produces: `loadTelegramBotBindings(env, readSecrets)`、`getTelegramBotBinding(key)`。

- [ ] **Step 1: Write failing parser tests**

```ts
test('loads three bots without exposing tokens in serialized metadata', async () => {
  const bindings = await loadTelegramBotBindings(envFixture, async () => secretFixture);
  assert.deepEqual(bindings.map(({ key, personaId, platforms }) => ({ key, personaId, platforms })), expected);
  assert.doesNotMatch(JSON.stringify(bindings.map(publicTelegramBotBinding)), /123456:/);
});
```

- [ ] **Step 2: Run RED**

Run: `npx tsx --test src/lib/telegram-bots.test.ts`

Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement strict parsing and legacy fallback**

```ts
export const telegramBotBindingSchema = z.object({
  key: z.string().regex(/^[a-z0-9-]+$/),
  tokenEnv: z.string().regex(/^TELEGRAM_[A-Z0-9_]*TOKEN$/),
  personaId: personaIdSchema,
  platforms: z.array(platformIdSchema).min(1),
}).strict();
```

- [ ] **Step 4: Run GREEN**

Run: `npx tsx --test src/lib/telegram-bots.test.ts`

Expected: PASS.

### Task 2: Item 快照与旧数据迁移

**Files:**
- Modify: `src/lib/types.ts`
- Modify: `src/lib/items.ts`
- Test: `src/lib/types.test.ts`
- Test: `src/lib/items.test.ts`

**Interfaces:**
- Consumes: Bot public identity、persona、platforms、update。
- Produces: durable `CollectorItem` routing snapshot。

- [ ] **Step 1: Write failing compatibility tests**

```ts
test('parses legacy items and persists a new bot routing snapshot', () => {
  assert.equal(collectorItemSchema.parse(legacy).telegramBotKey, 'default');
  const item = createCollectorItem({ ...telegramInput, telegramBotKey: 'side-hustle', personaId: 'side-hustle', targetPublishPlatforms: ['xiaohongshu', 'toutiao'] });
  assert.deepEqual(item.targetPublishPlatforms, ['xiaohongshu', 'toutiao']);
});
```

- [ ] **Step 2: Run RED**

Run: `npx tsx --test src/lib/types.test.ts src/lib/items.test.ts`

Expected: FAIL on missing routing fields.

- [ ] **Step 3: Add schema defaults and input fields**

Implement the exact fields from the design; never persist token.

- [ ] **Step 4: Run GREEN**

Run: `npx tsx --test src/lib/types.test.ts src/lib/items.test.ts`

Expected: PASS.

### Task 3: 单进程多 Bot receiver

**Files:**
- Refactor: `scripts/telegram-receiver.ts`
- Create: `src/lib/telegram-receiver.ts`
- Test: `src/lib/telegram-receiver.test.ts`

**Interfaces:**
- Consumes: `TelegramBotBinding[]`。
- Produces: independent poll loops and item snapshots。

- [ ] **Step 1: Write failing isolation tests**

```ts
test('same update id is processed once per actual bot id', async () => {
  await processTelegramUpdate(botA, update42, deps);
  await processTelegramUpdate(botB, update42, deps);
  assert.equal(savedItems.length, 2);
  assert.notEqual(savedItems[0].telegramBotId, savedItems[1].telegramBotId);
});
```

- [ ] **Step 2: Run RED**

Run: `npx tsx --test src/lib/telegram-receiver.test.ts`

Expected: FAIL because receiver logic is not injectable.

- [ ] **Step 3: Implement per-Bot Redis keys and isolated loops**

```ts
export const botOffsetKey = (botId: number) => `collector:telegram:bot:${botId}:last-update-id`;
export const botProcessedKey = (botId: number) => `collector:telegram:bot:${botId}:processed-updates`;
```

Use `Promise.all(bindings.map(runBotPollingLoop))`; each loop catches and backs off independently.

- [ ] **Step 4: Run GREEN**

Run: `npx tsx --test src/lib/telegram-receiver.test.ts`

Expected: PASS.

### Task 4: 平台快照贯穿生成、发布和回调

**Files:**
- Modify: `src/lib/automation-runner.ts`
- Modify: `src/lib/publish-service.ts`
- Modify: `src/lib/telegram.ts`
- Test: `src/lib/publish-service.test.ts`
- Test: `src/lib/cover-image.test.ts`

**Interfaces:**
- Consumes: `resolveItemPublishPlatforms(item, globalPlatforms)` and `telegramBotKey`。
- Produces: stable generation/publish order and original-Bot notifications。

- [ ] **Step 1: Write failing snapshot tests**

```ts
test('global platform changes do not alter a queued item', () => {
  assert.deepEqual(resolveItemPublishPlatforms(itemWithSnapshot, ['wechat']), ['x', 'xiaohongshu']);
});

test('unknown callback bot never falls back to the default bot', async () => {
  await assert.rejects(() => sendTelegramMessage({ botKey: 'missing', chatId: 1 }, 'x'), /unknown telegram bot/i);
});
```

- [ ] **Step 2: Run RED**

Run: `npx tsx --test src/lib/publish-service.test.ts src/lib/cover-image.test.ts`

Expected: FAIL because global config and default token are still hard-coded.

- [ ] **Step 3: Implement snapshot resolver and callback target**

```ts
export function resolveItemPublishPlatforms(item: CollectorItem, fallback: PlatformId[]) {
  if (item.targetPublishPlatforms.length) return orderPublishPlatforms(item.targetPublishPlatforms);
  const artifacts = Object.keys(item.platformArtifacts) as PlatformId[];
  return artifacts.length ? orderPublishPlatforms(artifacts) : orderPublishPlatforms(fallback);
}
```

- [ ] **Step 4: Run GREEN and full collector tests**

Run: `npm test && npm run typecheck`

Expected: all tests PASS with no token in logs or snapshots.

### Task 5: Bot API identity verification

**Files:**
- Runtime secret: `.runtime/telegram-bot-secrets.json`.

- [ ] **Step 1: Verify three `getMe` responses**

Call Bot API without printing tokens and assert usernames match configured bindings.

- [ ] **Step 2: Verify no webhook conflicts**

Call `getWebhookInfo` for every Bot; expected `url` is empty before long polling.

- [ ] **Step 3: Start receiver and verify logs**

Run: `npm run receiver`

Expected: three distinct usernames connect, each with an independent offset key.

