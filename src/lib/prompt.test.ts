import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_PLATFORM_PROMPTS,
  composeArticleSystemPrompt,
  platformPromptSetSchema,
} from "./prompt";

const validPromptSet = {
  article_main: "目标平台专属主提示词",
  article_format: "目标平台专属格式",
  article_repair: "目标平台专属修复",
  polishLevel: 0.75,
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
