import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PLATFORM_PROMPTS } from "./prompt";
import {
  createDefaultPromptStudioLibrary,
  getPromptRecipe,
  getPromptStudioLibrary,
  listPublicBotBindings,
  setPromptStudioLibrary,
  type PromptStudioStore,
} from "./prompt-studio";

test("migrates v1 platform prompts into the project prompt file", async () => {
  const store = createFakeStore(new Map([
    ["collector:platform-prompt-library:v1", JSON.stringify(DEFAULT_PLATFORM_PROMPTS)],
  ]));
  const library = await getPromptStudioLibrary(store);

  assert.deepEqual(library.recipes["ai-developer:wechat"].skillIds, ["wechat-gzh-compatible-article"]);
  assert.equal(library.personas["ai-developer"].id, "ai-developer");
  assert.deepEqual(store.writes, [library]);
});

test("repairs legacy mojibake when loading the saved prompt studio library", async () => {
  const saved = createDefaultPromptStudioLibrary();
  saved.personas["ai-developer"].name = String.fromCharCode(0xe5, 0xae, 0x9e, 0xe6, 0x88, 0x98);
  saved.personas["ai-developer"].prompt = String.fromCharCode(0xe5, 0xae, 0x9e, 0xe8, 0xb7, 0xaf);

  const store = createFakeStore(new Map([
    ["collector:prompt-studio-library:v1", JSON.stringify(saved)],
  ]));
  const library = await getPromptStudioLibrary(store);

  assert.equal(library.personas["ai-developer"].name, "\u5b9e\u6218");
  assert.equal(library.personas["ai-developer"].prompt, "\u5b9e\u8def");
  assert.deepEqual(store.writes, [library]);
});

test("preserves a custom persona field when legacy corruption is irreversible", async () => {
  const saved = createDefaultPromptStudioLibrary();
  const customName = String.fromCharCode(0xe6, 0xb8, 0xa9, 0xef, 0xbf, 0xbd, 0xc2, 0x85);
  saved.personas["emotional-companion"].name = customName;

  const store = createFakeStore(new Map([
    ["collector:prompt-studio-library:v1", JSON.stringify(saved)],
  ]));
  const library = await getPromptStudioLibrary(store);

  assert.equal(library.personas["emotional-companion"].name, customName);
});

test("rejects recipe skills that do not support its platform", async () => {
  const library = createDefaultPromptStudioLibrary();
  library.recipes["ai-developer:wechat"] = { skillIds: ["xiaohongshu-mobile-note"], instruction: "" };

  await assert.rejects(() => setPromptStudioLibrary(library, createFakeStore()), /xiaohongshu-mobile-note.*wechat/);
});

test("rejects personas whose dictionary key differs from their id", async () => {
  const library = createDefaultPromptStudioLibrary();
  library.personas["ai-developer"] = {
    ...library.personas["ai-developer"],
    id: "side-hustle",
  };

  await assert.rejects(() => setPromptStudioLibrary(library, createFakeStore()), /persona id.*ai-developer/i);
});

test("returns the versioned recipe for a persona and platform", async () => {
  const recipe = await getPromptRecipe("ai-developer", "wechat", createFakeStore());

  assert.deepEqual(recipe, {
    skillIds: ["wechat-gzh-compatible-article"],
    instruction: "",
  });
});

test("updates the project prompt file instead of Redis", async () => {
  const store = createFakeStore();
  const library = createDefaultPromptStudioLibrary();
  library.personas["side-hustle"].name = "副业增长教练";

  const saved = await setPromptStudioLibrary(library, store);

  assert.deepEqual(store.writes, [saved]);
  assert.equal((await getPromptStudioLibrary(store)).personas["side-hustle"].name, "副业增长教练");
});

test("returns read-only bot summaries without credentials or chat ids", () => {
  const summary = listPublicBotBindings([{
    key: "default",
    tokenEnv: "TELEGRAM_BOT_TOKEN",
    token: "123456:super-secret",
    expectedBotId: 123456,
    allowedChatIds: [9001],
    personaId: "ai-developer",
    platforms: ["wechat", "toutiao"],
  }]);

  assert.deepEqual(summary, [{
    key: "default",
    expectedBotId: 123456,
    personaId: "ai-developer",
    platforms: ["wechat", "toutiao"],
  }]);
  assert.doesNotMatch(JSON.stringify(summary), /super-secret|tokenEnv|allowedChatIds/i);
});

function createFakeStore(values = new Map<string, string>()) {
  const writes: unknown[] = [];
  const store: PromptStudioStore = {
    readProjectLibrary: async () => values.has("project") ? JSON.parse(values.get("project")!) : null,
    writeProjectLibrary: async (library) => {
      values.set("project", JSON.stringify(library));
      writes.push(library);
    },
    readLegacyStudioLibrary: async () => values.has("collector:prompt-studio-library:v1")
      ? JSON.parse(values.get("collector:prompt-studio-library:v1")!)
      : null,
    readLegacyPlatformLibrary: async () => values.has("collector:platform-prompt-library:v1")
      ? JSON.parse(values.get("collector:platform-prompt-library:v1")!)
      : null,
  };
  return Object.assign(store, { writes });
}
