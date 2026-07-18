import assert from "node:assert/strict";
import test from "node:test";
import type { TelegramBotBinding } from "./telegram-bots";
import {
  botOffsetKey,
  botProcessedKey,
  createAutomationDrainTrigger,
  processTelegramUpdate,
  type TelegramBotIdentity,
} from "./telegram-receiver";
import type { CollectorItem } from "./types";

const botA: TelegramBotBinding = {
  key: "default",
  tokenEnv: "TELEGRAM_BOT_TOKEN",
  token: "token-a-must-not-persist",
  expectedBotId: 1001,
  allowedChatIds: [9],
  personaId: "ai-developer",
  platforms: ["wechat"],
};
const botB: TelegramBotBinding = {
  key: "side-hustle",
  tokenEnv: "TELEGRAM_SIDE_HUSTLE_BOT_TOKEN",
  token: "token-b-must-not-persist",
  expectedBotId: 2002,
  allowedChatIds: [9],
  personaId: "side-hustle",
  platforms: ["toutiao", "baijiahao"],
};
const identityA: TelegramBotIdentity = { id: 1001, username: "ai_bot" };
const identityB: TelegramBotIdentity = { id: 2002, username: "money_bot" };

test("the same update id is processed once per actual Telegram bot id", async () => {
  const processed = new Map<string, Set<string>>();
  const savedItems: CollectorItem[] = [];
  const deps = {
    isProcessed: async (key: string, id: string) => processed.get(key)?.has(id) ?? false,
    markProcessed: async (key: string, id: string) => {
      const ids = processed.get(key) ?? new Set<string>();
      ids.add(id);
      processed.set(key, ids);
    },
    saveItems: async (items: CollectorItem[]) => {
      savedItems.push(...items);
      return items;
    },
    reply: async () => undefined,
    triggerAutomationDrain: () => undefined,
  };
  const update = {
    update_id: 42,
    message: { message_id: 7, text: "https://example.com/post", chat: { id: 9 } },
  };

  await processTelegramUpdate(botA, identityA, update, deps);
  await processTelegramUpdate(botB, identityB, update, deps);
  await processTelegramUpdate(botA, identityA, update, deps);

  assert.equal(savedItems.length, 2);
  assert.notEqual(savedItems[0].telegramBotId, savedItems[1].telegramBotId);
  assert.deepEqual(savedItems.map((item) => item.targetPublishPlatforms), [["wechat"], ["toutiao", "baijiahao"]]);
  assert.deepEqual(savedItems.map((item) => item.personaId), ["ai-developer", "side-hustle"]);
  assert.equal(JSON.stringify(savedItems).includes("must-not-persist"), false);
  assert.equal(processed.get(botProcessedKey(identityA.id))?.has("42"), true);
  assert.equal(processed.get(botProcessedKey(identityB.id))?.has("42"), true);
});

test("uses independent durable offset and processed keys for each bot id", () => {
  assert.equal(botOffsetKey(1001), "collector:telegram:bot:1001:last-update-id");
  assert.equal(botProcessedKey(1001), "collector:telegram:bot:1001:processed-updates");
  assert.notEqual(botOffsetKey(1001), botOffsetKey(2002));
  assert.notEqual(botProcessedKey(1001), botProcessedKey(2002));
});

test("marks a text update without links and replies without starting automation", async () => {
  let marked = false;
  let reply = "";
  let drainCount = 0;

  const result = await processTelegramUpdate(botA, identityA, {
    update_id: 99,
    message: { message_id: 8, text: "没有链接", chat: { id: 9 } },
  }, {
    isProcessed: async () => false,
    markProcessed: async () => { marked = true; },
    saveItems: async () => [],
    reply: async (_chatId, text) => { reply = text; },
    triggerAutomationDrain: () => { drainCount += 1; },
  });

  assert.equal(result.savedCount, 0);
  assert.equal(marked, true);
  assert.match(reply, /No link detected/);
  assert.equal(drainCount, 0);
});

test("an unauthorized chat is marked processed without creating items or triggering automation", async () => {
  let marked = false;
  let saveCount = 0;
  let drainCount = 0;

  const result = await processTelegramUpdate(botA, identityA, {
    update_id: 100,
    message: { message_id: 9, text: "https://example.com/blocked", chat: { id: 999 } },
  }, {
    isProcessed: async () => false,
    markProcessed: async () => { marked = true; },
    saveItems: async (items) => { saveCount += items.length; return items; },
    reply: async () => undefined,
    triggerAutomationDrain: () => { drainCount += 1; },
  });

  assert.deepEqual(result, { duplicate: false, savedCount: 0, unauthorized: true });
  assert.equal(marked, true);
  assert.equal(saveCount, 0);
  assert.equal(drainCount, 0);
});

test("automation drain trigger performs one follow-up pass when work arrives during an active drain", async () => {
  let releaseFirst!: () => void;
  let calls = 0;
  const firstDrain = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const trigger = createAutomationDrainTrigger(async () => {
    calls += 1;
    if (calls === 1) await firstDrain;
  });

  trigger();
  trigger();
  releaseFirst();
  await trigger.waitForIdle();

  assert.equal(calls, 2);
});

test("automation drain trigger retries when another process temporarily owns the worker lock", async () => {
  let calls = 0;
  const trigger = createAutomationDrainTrigger(async () => {
    calls += 1;
    return calls > 1;
  }, undefined, 0);

  trigger();
  await trigger.waitForIdle();

  assert.equal(calls, 2);
});
