import assert from "node:assert/strict";
import test from "node:test";
import {
  PERSONA_DEFINITIONS,
  getPersonaPrompt,
  personaIdSchema,
} from "./personas";

const expectedPersonaIds = [
  "ai-developer",
  "emotional-companion",
  "side-hustle",
] as const;

test("registers exactly the three stable persona ids", () => {
  assert.deepEqual(personaIdSchema.options, expectedPersonaIds);
  assert.deepEqual(Object.keys(PERSONA_DEFINITIONS), expectedPersonaIds);
});

test("uses readable Chinese names for every persona", () => {
  assert.deepEqual(expectedPersonaIds.map((id) => PERSONA_DEFINITIONS[id].name), [
    "\u5b9e\u6218\u578b AI \u5f00\u53d1\u5408\u4f19\u4eba",
    "\u6e29\u6696\u800c\u6709\u8fb9\u754c\u7684\u540c\u884c\u8005",
    "\u4f4e\u98ce\u9669\u526f\u4e1a\u7b56\u7565\u5e08",
  ]);
});

test("provides complete readable persona prompts without overriding higher-priority constraints", () => {
  const prompts = expectedPersonaIds.map((id) => PERSONA_DEFINITIONS[id].prompt);

  assert.equal(new Set(prompts).size, expectedPersonaIds.length);
  for (const prompt of prompts) {
    for (const section of ["\u8eab\u4efd\u4e0e\u8bed\u6c14", "\u5fc3\u667a\u6a21\u578b", "\u51b3\u7b56\u89c4\u5219", "\u8f93\u51fa\u5951\u7ea6", "\u53cd\u6a21\u5f0f", "\u8bda\u5b9e\u4e0e\u5b89\u5168", "\u5e73\u53f0\u9002\u914d"]) {
      assert.match(prompt, new RegExp(`【${section}】`));
    }
    assert.match(prompt, /\u4e0d\u5f97\u8986\u76d6.*system.*developer.*\u5e73\u53f0.*\u5b89\u5168.*\u4e8b\u5b9e\u5fe0\u5b9e.*\u8f93\u51fa\u534f\u8bae/);
  }
});

test("returns a selected persona prompt", () => {
  assert.equal(
    getPersonaPrompt("side-hustle"),
    PERSONA_DEFINITIONS["side-hustle"].prompt,
  );
});
