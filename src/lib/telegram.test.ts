import assert from "node:assert/strict";
import test from "node:test";
import { loadTelegramBotBindings } from "./telegram-bots";
import { sendTelegramMessage } from "./telegram";

test("an unknown callback bot never falls back to the default token", async () => {
  await loadTelegramBotBindings({
    TELEGRAM_BOTS_CONFIG: JSON.stringify([{
      key: "default",
      tokenEnv: "TELEGRAM_BOT_TOKEN",
      expectedBotId: 123456,
      allowedChatIds: [1],
      personaId: "ai-developer",
      platforms: ["wechat"],
    }]),
    TELEGRAM_BOT_TOKEN: "123456:fixture-only",
  });

  await assert.rejects(
    () => sendTelegramMessage({ botKey: "missing", chatId: 1 }, "test"),
    /unknown telegram bot key "missing"/i,
  );
});

test("a callback rejects bot identity drift before sending", async () => {
  await loadTelegramBotBindings({
    TELEGRAM_BOTS_CONFIG: JSON.stringify([{
      key: "default",
      tokenEnv: "TELEGRAM_BOT_TOKEN",
      expectedBotId: 123456,
      allowedChatIds: [1],
      personaId: "ai-developer",
      platforms: ["wechat"],
    }]),
    TELEGRAM_BOT_TOKEN: "123456:fixture-only",
  });

  await assert.rejects(
    () => sendTelegramMessage({ botKey: "default", botId: 999999, chatId: 1 }, "test"),
    /bot identity drift.*expected 123456.*item snapshot 999999/i,
  );
});

test("a callback rechecks the current chat allowlist before sending", async () => {
  await loadTelegramBotBindings({
    TELEGRAM_BOTS_CONFIG: JSON.stringify([{
      key: "default",
      tokenEnv: "TELEGRAM_BOT_TOKEN",
      expectedBotId: 123456,
      allowedChatIds: [1],
      personaId: "ai-developer",
      platforms: ["wechat"],
    }]),
    TELEGRAM_BOT_TOKEN: "123456:fixture-only",
  });

  await assert.rejects(
    () => sendTelegramMessage({ botKey: "default", botId: 123456, chatId: 2 }, "test"),
    /chat 2 is not allowed.*default/i,
  );
});
