import assert from "node:assert/strict";
import test from "node:test";
import { createTelegramBotRoutingRouteHandlers } from "./route";
import type { TelegramBotBinding } from "@/lib/telegram-bots";

const bindings: TelegramBotBinding[] = [
  {
    key: "ai-developer",
    tokenEnv: "TELEGRAM_AI_DEVELOPER_TOKEN",
    token: "123:secret",
    expectedBotId: 123,
    allowedChatIds: [9001],
    personaId: "ai-developer",
    platforms: ["wechat", "toutiao"],
  },
  {
    key: "side-hustle",
    tokenEnv: "TELEGRAM_SIDE_HUSTLE_TOKEN",
    token: "456:secret",
    expectedBotId: 456,
    allowedChatIds: [9001],
    personaId: "side-hustle",
    platforms: ["xiaohongshu"],
  },
];

test("GET returns editable routing without tokens or chat allowlists", async () => {
  const handlers = createTelegramBotRoutingRouteHandlers({
    loadBindings: async () => bindings,
    updateRouting: async () => { throw new Error("not expected"); },
  });

  const response = await handlers.get();
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(payload.bots, [
    { key: "ai-developer", personaId: "ai-developer", platforms: ["wechat", "toutiao"] },
    { key: "side-hustle", personaId: "side-hustle", platforms: ["xiaohongshu"] },
  ]);
  assert.doesNotMatch(JSON.stringify(payload), /secret|tokenEnv|allowedChatIds/i);
});

test("PUT writes the complete bot-platform mapping", async () => {
  let saved: unknown;
  const handlers = createTelegramBotRoutingRouteHandlers({
    loadBindings: async () => bindings,
    updateRouting: async (input) => {
      saved = input;
      return [
        { ...bindings[0], platforms: ["baijiahao"] },
        { ...bindings[1], platforms: ["bilibili", "wechat"] },
      ];
    },
  });

  const response = await handlers.put(jsonRequest({
    bots: [
      { key: "ai-developer", platforms: ["baijiahao"] },
      { key: "side-hustle", platforms: ["bilibili", "wechat"] },
    ],
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(saved, {
    bots: [
      { key: "ai-developer", platforms: ["baijiahao"] },
      { key: "side-hustle", platforms: ["bilibili", "wechat"] },
    ],
  });
  assert.deepEqual((await response.json()).bots[0].platforms, ["baijiahao"]);
});

test("PUT rejects malformed or duplicate platform mappings", async () => {
  const handlers = createTelegramBotRoutingRouteHandlers({
    loadBindings: async () => bindings,
    updateRouting: async () => { throw new Error("not expected"); },
  });

  const response = await handlers.put(jsonRequest({
    bots: [{ key: "ai-developer", platforms: ["wechat", "wechat"] }],
  }));

  assert.equal(response.status, 400);
});

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/telegram-bot-routing", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
