import assert from "node:assert/strict";
import test from "node:test";
import { loadPlatformContentSkills } from "./content-skills";
import { PERSONA_DEFINITIONS } from "./personas";
import {
  DEFAULT_PLATFORM_PROMPTS,
  composeArticleSystemPrompt,
  getPromptLibrary,
  hydratePlatformPromptLibrary,
  platformPromptSetSchema,
  setPlatformPromptLibrary,
} from "./prompt";

const validPromptSet = {
  article_main: "目标平台专属主提示词",
  article_format: "目标平台专属格式",
  article_repair: "目标平台专属修复",
  polishLevel: 0.75,
  skillIds: [],
};

test("uses only the requested platform prompt set", () => {
  const system = composeArticleSystemPrompt(validPromptSet);

  assert.match(system, /目标平台专属主提示词/);
  assert.match(system, /目标平台专属格式/);
  assert.doesNotMatch(system, /微信公众号/);
  assert.doesNotMatch(system, /目标平台专属修复/);
  assert.match(system, /润色程度：0\.75/);
});

test("rejects polish levels outside the closed interval", () => {
  assert.throws(() => platformPromptSetSchema.parse({ ...validPromptSet, polishLevel: -0.01 }));
  assert.throws(() => platformPromptSetSchema.parse({ ...validPromptSet, polishLevel: 1.01 }));
  assert.doesNotThrow(() => platformPromptSetSchema.parse({ ...validPromptSet, polishLevel: 0 }));
  assert.doesNotThrow(() => platformPromptSetSchema.parse({ ...validPromptSet, polishLevel: 1 }));
});

test("provides distinct main prompts and keeps the default X prompt free of WeChat constraints", () => {
  const mainPrompts = Object.values(DEFAULT_PLATFORM_PROMPTS).map((prompt) => prompt.article_main);

  assert.equal(new Set(mainPrompts).size, 6);
  assert.doesNotMatch(DEFAULT_PLATFORM_PROMPTS.x.article_main, /微信公众号/);
  assert.match(DEFAULT_PLATFORM_PROMPTS.x.article_main, /短帖|线程/);
});

test("keeps the default WeChat role source-driven instead of forcing a historical topic", () => {
  assert.match(DEFAULT_PLATFORM_PROMPTS.wechat.article_main, /忠于.*参考|不得.*虚构/);
  assert.doesNotMatch(DEFAULT_PLATFORM_PROMPTS.wechat.article_main, /中美 AI 竞争|中国 AI 自主能力/);
  assert.ok(DEFAULT_PLATFORM_PROMPTS.wechat.polishLevel <= 0.1);
});

test("composes role, skills, output protocol, and polish constraints in a stable order", async () => {
  const { skills } = await loadPlatformContentSkills({
    platform: "wechat",
    skillIds: ["wechat-gzh-compatible-article"],
  });
  const system = composeArticleSystemPrompt(validPromptSet, skills);
  const roleIndex = system.indexOf("目标平台专属主提示词");
  const skillIndex = system.indexOf("CONTENT_SKILL id=\"wechat-gzh-compatible-article\"");
  const formatIndex = system.indexOf("目标平台专属格式");
  const polishIndex = system.indexOf("润色程度：0.75");

  assert.ok(roleIndex < skillIndex && skillIndex < formatIndex && formatIndex < polishIndex);
  assert.match(system, /示例只用于说明格式，不得作为参考内容中的事实/);
});

test("composes platform, persona, skills, protocol, and polish in that order", async () => {
  const { skills } = await loadPlatformContentSkills({
    platform: "wechat",
    skillIds: ["wechat-gzh-compatible-article"],
  });
  const persona = PERSONA_DEFINITIONS["ai-developer"];
  const system = composeArticleSystemPrompt(validPromptSet, skills, persona);
  const roleIndex = system.indexOf("目标平台专属主提示词");
  const personaIndex = system.indexOf("实战型 AI 开发合伙人");
  const skillIndex = system.indexOf("CONTENT_SKILL id=\"wechat-gzh-compatible-article\"");
  const formatIndex = system.indexOf("目标平台专属格式");
  const polishIndex = system.indexOf("润色程度：0.75");

  assert.ok(roleIndex < personaIndex);
  assert.ok(personaIndex < skillIndex);
  assert.ok(skillIndex < formatIndex);
  assert.ok(formatIndex < polishIndex);
  assert.match(system, /<PERSONA id="ai-developer">/);
});

test("configures isolated default skills for WeChat and Xiaohongshu", () => {
  assert.deepEqual(DEFAULT_PLATFORM_PROMPTS.wechat.skillIds, ["wechat-gzh-compatible-article"]);
  assert.deepEqual(DEFAULT_PLATFORM_PROMPTS.xiaohongshu.skillIds, ["xiaohongshu-mobile-note"]);
  assert.deepEqual(DEFAULT_PLATFORM_PROMPTS.toutiao.skillIds, []);
  assert.deepEqual(DEFAULT_PLATFORM_PROMPTS.baijiahao.skillIds, []);
  assert.deepEqual(DEFAULT_PLATFORM_PROMPTS.bilibili.skillIds, []);
  assert.deepEqual(DEFAULT_PLATFORM_PROMPTS.x.skillIds, []);
});

test("hydrates missing skill ids from platform defaults and preserves explicit empty selections", () => {
  const oldLibrary = structuredClone(DEFAULT_PLATFORM_PROMPTS) as unknown as Record<string, Record<string, unknown>>;
  delete oldLibrary.wechat.skillIds;
  oldLibrary.xiaohongshu.skillIds = [];

  const hydrated = hydratePlatformPromptLibrary(oldLibrary);

  assert.deepEqual(hydrated.wechat.skillIds, ["wechat-gzh-compatible-article"]);
  assert.deepEqual(hydrated.xiaohongshu.skillIds, []);
});

test("reads an old Redis prompt library without requiring a manual migration", async () => {
  const oldLibrary = structuredClone(DEFAULT_PLATFORM_PROMPTS) as unknown as Record<string, Record<string, unknown>>;
  for (const prompt of Object.values(oldLibrary)) delete prompt.skillIds;

  await withFakeRedis(new Map([
    ["collector:platform-prompt-library:v1", JSON.stringify(oldLibrary)],
  ]), async () => {
    const library = await getPromptLibrary();
    assert.deepEqual(library.wechat.skillIds, ["wechat-gzh-compatible-article"]);
    assert.deepEqual(library.xiaohongshu.skillIds, ["xiaohongshu-mobile-note"]);
    assert.deepEqual(library.x.skillIds, []);
  });
});

test("rejects unknown and cross-platform skill bindings before saving", async () => {
  const wrongPlatform = structuredClone(DEFAULT_PLATFORM_PROMPTS);
  wrongPlatform.wechat.skillIds = ["xiaohongshu-mobile-note"];
  const unknown = structuredClone(DEFAULT_PLATFORM_PROMPTS);
  unknown.x.skillIds = ["not-installed"];

  await withFakeRedis(new Map(), async () => {
    await assert.rejects(() => setPlatformPromptLibrary(wrongPlatform), /xiaohongshu-mobile-note.*不支持.*wechat/);
    await assert.rejects(() => setPlatformPromptLibrary(unknown), /未找到.*not-installed/);
  });
});

async function withFakeRedis(values: Map<string, string>, run: () => Promise<void>) {
  const key = "redisClient";
  const previous = Reflect.get(globalThis, key);
  Reflect.set(globalThis, key, {
    isOpen: true,
    get: async (name: string) => values.get(name) ?? null,
    set: async (name: string, value: string) => {
      values.set(name, value);
      return "OK";
    },
  });

  try {
    await run();
  } finally {
    if (previous === undefined) Reflect.deleteProperty(globalThis, key);
    else Reflect.set(globalThis, key, previous);
  }
}
