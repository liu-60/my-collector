import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  getTelegramBotBinding,
  loadTelegramBotBindings,
  publicTelegramBotBinding,
  validateTelegramBotIdentities,
} from "./telegram-bots";

const configuredBots = [
  {
    key: "default",
    tokenEnv: "TELEGRAM_BOT_TOKEN",
    expectedBotId: 111111,
    allowedChatIds: [9001],
    personaId: "ai-developer",
    platforms: ["x", "xiaohongshu"],
  },
  {
    key: "emotional-companion",
    tokenEnv: "TELEGRAM_EMOTIONAL_BOT_TOKEN",
    expectedBotId: 222222,
    allowedChatIds: [9001],
    personaId: "emotional-companion",
    platforms: ["xiaohongshu", "wechat"],
  },
  {
    key: "side-hustle",
    tokenEnv: "TELEGRAM_SIDE_HUSTLE_BOT_TOKEN",
    expectedBotId: 333333,
    allowedChatIds: [9001],
    personaId: "side-hustle",
    platforms: ["xiaohongshu", "toutiao", "baijiahao"],
  },
] as const;

function configuredEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    TELEGRAM_BOTS_CONFIG: JSON.stringify(configuredBots),
    TELEGRAM_BOT_SECRETS_FILE: ".runtime/test-telegram-secrets.json",
    TELEGRAM_BOT_TOKEN: "111111:default-secret",
    ...overrides,
  };
}

const secretFixture = {
  TELEGRAM_EMOTIONAL_BOT_TOKEN: "222222:emotional-secret",
  TELEGRAM_SIDE_HUSTLE_BOT_TOKEN: "333333:side-secret",
};

test("loads three bots and exposes only token-free public metadata", async () => {
  const bindings = await loadTelegramBotBindings(configuredEnv(), async (filePath) => {
    assert.equal(filePath, ".runtime/test-telegram-secrets.json");
    return secretFixture;
  });

  assert.deepEqual(
    bindings.map(({ key, personaId, platforms }) => ({ key, personaId, platforms })),
    configuredBots.map(({ key, personaId, platforms }) => ({ key, personaId, platforms: [...platforms] })),
  );
  assert.equal(bindings[0].token, "111111:default-secret");
  assert.equal(bindings[1].token, "222222:emotional-secret");

  const serializedMetadata = JSON.stringify(bindings.map(publicTelegramBotBinding));
  assert.doesNotMatch(serializedMetadata, /111111:|222222:|333333:/);
  assert.doesNotMatch(serializedMetadata, /secret/i);
});

test("uses the project routing file for persona and platforms while keeping credentials external", async () => {
  const writes: unknown[] = [];
  const bindings = await loadTelegramBotBindings(configuredEnv(), async () => secretFixture, {
    read: async () => ({
      schemaVersion: 1,
      bots: [
        { key: "default", personaId: "ai-developer", platforms: ["wechat"] },
        { key: "emotional-companion", personaId: "emotional-companion", platforms: ["toutiao", "wechat"] },
        { key: "side-hustle", personaId: "side-hustle", platforms: ["baijiahao"] },
      ],
    }),
    write: async (routing) => { writes.push(routing); },
  });

  assert.deepEqual(bindings.map(({ key, personaId, platforms }) => ({ key, personaId, platforms })), [
    { key: "default", personaId: "ai-developer", platforms: ["wechat"] },
    { key: "emotional-companion", personaId: "emotional-companion", platforms: ["toutiao", "wechat"] },
    { key: "side-hustle", personaId: "side-hustle", platforms: ["baijiahao"] },
  ]);
  assert.deepEqual(writes, []);
  assert.doesNotMatch(JSON.stringify(bindings.map(publicTelegramBotBinding)), /secret|tokenEnv|allowedChatIds/i);
});

test("initializes a missing project routing file from the existing bot configuration", async () => {
  const writes: unknown[] = [];
  await loadTelegramBotBindings(configuredEnv(), async () => secretFixture, {
    read: async () => null,
    write: async (routing) => { writes.push(routing); },
  });

  assert.deepEqual(writes, [{
    schemaVersion: 1,
    bots: configuredBots.map(({ key, personaId, platforms }) => ({ key, personaId, platforms: [...platforms] })),
  }]);
});

test("merges a newly configured bot into an existing project routing file", async () => {
  const writes: unknown[] = [];
  const bindings = await loadTelegramBotBindings(configuredEnv(), async () => secretFixture, {
    read: async () => ({
      schemaVersion: 1,
      bots: [{ key: "default", personaId: "ai-developer", platforms: ["wechat"] }],
    }),
    write: async (routing) => { writes.push(routing); },
  });

  assert.deepEqual(bindings.map(({ key, platforms }) => ({ key, platforms })), [
    { key: "default", platforms: ["wechat"] },
    { key: "emotional-companion", platforms: ["xiaohongshu", "wechat"] },
    { key: "side-hustle", platforms: ["xiaohongshu", "toutiao", "baijiahao"] },
  ]);
  assert.deepEqual(writes, [{
    schemaVersion: 1,
    bots: [
      { key: "default", personaId: "ai-developer", platforms: ["wechat"] },
      { key: "emotional-companion", personaId: "emotional-companion", platforms: ["xiaohongshu", "wechat"] },
      { key: "side-hustle", personaId: "side-hustle", platforms: ["xiaohongshu", "toutiao", "baijiahao"] },
    ],
  }]);
});

test("prefers an environment token over the secrets file value", async () => {
  const bindings = await loadTelegramBotBindings(
    configuredEnv({ TELEGRAM_EMOTIONAL_BOT_TOKEN: "444444:environment-wins" }),
    async () => ({
      ...secretFixture,
      TELEGRAM_EMOTIONAL_BOT_TOKEN: "555555:file-loses",
    }),
  );

  assert.equal(bindings[1].token, "444444:environment-wins");
});

test("reads token values from the configured gitignored JSON secrets file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "telegram-bots-"));
  const secretsPath = join(directory, "telegram-bot-secrets.json");
  await writeFile(secretsPath, JSON.stringify({ TELEGRAM_BOT_TOKEN: "666666:file-token" }), "utf8");

  try {
    const bindings = await loadTelegramBotBindings({
      TELEGRAM_BOTS_CONFIG: JSON.stringify([configuredBots[0]]),
      TELEGRAM_BOT_SECRETS_FILE: secretsPath,
    });
    assert.equal(bindings[0].token, "666666:file-token");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("supports the legacy TELEGRAM_BOT_TOKEN single-bot configuration", async () => {
  const bindings = await loadTelegramBotBindings({
    TELEGRAM_BOT_TOKEN: "777777:legacy-token",
    TELEGRAM_ALLOWED_CHAT_IDS: "9001,9002",
    PUBLISH_PLATFORMS: "toutiao,wechat",
  });

  assert.deepEqual(bindings.map(publicTelegramBotBinding), [
    {
      key: "default",
      expectedBotId: undefined,
      personaId: "ai-developer",
      platforms: ["toutiao", "wechat"],
    },
  ]);
  assert.equal(bindings[0].token, "777777:legacy-token");
});

test("makes loaded bindings available by key and rejects unknown callback bots", async () => {
  await loadTelegramBotBindings(configuredEnv(), async () => secretFixture);

  assert.equal(getTelegramBotBinding("side-hustle").personaId, "side-hustle");
  assert.throws(() => getTelegramBotBinding("missing"), /unknown telegram bot key "missing"/i);
});

test("rejects duplicate bot keys", async () => {
  const duplicateConfig = [...configuredBots, { ...configuredBots[0] }];
  await assert.rejects(
    () => loadTelegramBotBindings(configuredEnv({ TELEGRAM_BOTS_CONFIG: JSON.stringify(duplicateConfig) }), async () => secretFixture),
    /duplicate telegram bot key "default"/i,
  );
});

test("rejects empty platform lists", async () => {
  const invalidConfig = [{ ...configuredBots[0], platforms: [] }];
  await assert.rejects(
    () => loadTelegramBotBindings(configuredEnv({ TELEGRAM_BOTS_CONFIG: JSON.stringify(invalidConfig) }), async () => secretFixture),
    /platforms.*at least one platform/i,
  );
});

test("rejects unknown personas and platforms", async () => {
  await assert.rejects(
    () => loadTelegramBotBindings(configuredEnv({
      TELEGRAM_BOTS_CONFIG: JSON.stringify([{ ...configuredBots[0], personaId: "unknown-persona" }]),
    }), async () => secretFixture),
    /personaId.*ai-developer.*emotional-companion.*side-hustle/i,
  );

  await assert.rejects(
    () => loadTelegramBotBindings(configuredEnv({
      TELEGRAM_BOTS_CONFIG: JSON.stringify([{ ...configuredBots[0], platforms: ["unknown-platform"] }]),
    }), async () => secretFixture),
    /platforms\.0.*wechat.*xiaohongshu.*x/i,
  );
});

test("rejects duplicate platforms and unknown config fields", async () => {
  await assert.rejects(
    () => loadTelegramBotBindings(configuredEnv({
      TELEGRAM_BOTS_CONFIG: JSON.stringify([{ ...configuredBots[0], platforms: ["x", "x"] }]),
    }), async () => secretFixture),
    /duplicate platform "x"/i,
  );

  await assert.rejects(
    () => loadTelegramBotBindings(configuredEnv({
      TELEGRAM_BOTS_CONFIG: JSON.stringify([{ ...configuredBots[0], token: "must-not-be-inline" }]),
    }), async () => secretFixture),
    /unrecognized key.*token/i,
  );
});

test("rejects missing tokens without printing any resolved secret", async () => {
  await assert.rejects(
    () => loadTelegramBotBindings(
      configuredEnv({ TELEGRAM_BOT_TOKEN: undefined }),
      async () => secretFixture,
    ),
    /missing token.*default.*TELEGRAM_BOT_TOKEN/i,
  );
});

test("rejects duplicate resolved tokens before polling", async () => {
  await assert.rejects(
    () => loadTelegramBotBindings(configuredEnv(), async () => ({
      ...secretFixture,
      TELEGRAM_EMOTIONAL_BOT_TOKEN: "111111:default-secret",
    })),
    /duplicate telegram bot token.*default.*emotional-companion/i,
  );
});

test("identity preflight rejects duplicate actual bots and expected id mismatches", () => {
  const bindings = configuredBots.map((binding, index) => ({
    ...binding,
    platforms: [...binding.platforms],
    allowedChatIds: [...binding.allowedChatIds],
    token: `${index + 1}:secret`,
  }));

  assert.throws(
    () => validateTelegramBotIdentities(bindings, [
      { id: 111111, username: "default_bot" },
      { id: 111111, username: "duplicate_bot" },
      { id: 333333, username: "side_bot" },
    ]),
    /same actual telegram bot id 111111/i,
  );
  assert.throws(
    () => validateTelegramBotIdentities(bindings, [
      { id: 111111, username: "default_bot" },
      { id: 999999, username: "wrong_bot" },
      { id: 333333, username: "side_bot" },
    ]),
    /emotional-companion.*expected bot id 222222.*received 999999/i,
  );
});

test("configured bots require at least one allowed chat id", async () => {
  const invalidConfig = [{ ...configuredBots[0], allowedChatIds: [] }];
  await assert.rejects(
    () => loadTelegramBotBindings(configuredEnv({ TELEGRAM_BOTS_CONFIG: JSON.stringify(invalidConfig) })),
    /allowedChatIds.*at least one/i,
  );
});
