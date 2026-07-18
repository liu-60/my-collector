import assert from "node:assert/strict";
import test from "node:test";
import { classifyCollectorItemsForSave, createCollectorItem, telegramCollectorItemId } from "./items";

test("creates an item with an immutable Telegram bot routing snapshot", () => {
  const item = createCollectorItem({
    url: "https://example.com/article",
    telegramMessageId: 12,
    telegramChatId: 34,
    telegramBotKey: "emotional-companion",
    telegramBotId: 123456789,
    telegramBotUsername: "warm_companion_bot",
    telegramUpdateId: 56,
    targetPublishPlatforms: ["wechat"],
    personaId: "emotional-companion",
    collectedAt: new Date("2026-07-15T00:00:00.000Z"),
  });

  assert.equal(item.telegramBotKey, "emotional-companion");
  assert.equal(item.telegramBotId, 123456789);
  assert.equal(item.telegramBotUsername, "warm_companion_bot");
  assert.equal(item.telegramUpdateId, 56);
  assert.deepEqual(item.targetPublishPlatforms, ["wechat"]);
  assert.equal(item.personaId, "emotional-companion");
  assert.equal("token" in item, false);
});

test("creates a stable Telegram item id for update retries", () => {
  assert.equal(
    telegramCollectorItemId(123456789, 42, 0),
    telegramCollectorItemId(123456789, 42, 0),
  );
  assert.notEqual(
    telegramCollectorItemId(123456789, 42, 0),
    telegramCollectorItemId(123456789, 42, 1),
  );
  assert.notEqual(
    telegramCollectorItemId(123456789, 42, 0),
    telegramCollectorItemId(987654321, 42, 0),
  );
});

test("a retry reuses the stored item instead of resetting it for duplicate publication", () => {
  const id = telegramCollectorItemId(123456789, 42, 0);
  const retry = createCollectorItem({
    id,
    url: "https://example.com/article",
    telegramMessageId: 7,
    telegramChatId: 9,
    telegramBotId: 123456789,
    telegramUpdateId: 42,
  });
  const stored = { ...retry, number: 88, status: "processing" as const };
  const result = classifyCollectorItemsForSave([retry], [JSON.stringify(stored)]);

  assert.equal(result.newItems.length, 0);
  assert.equal(result.existingItems.get(id)?.number, 88);
  assert.equal(result.existingItems.get(id)?.status, "processing");
});
