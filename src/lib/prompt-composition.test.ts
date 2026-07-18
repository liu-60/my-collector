import assert from "node:assert/strict";
import test from "node:test";
import type { ContentSkill } from "./content-skills";
import { createDefaultPromptStudioLibrary } from "./prompt-studio";
import { composePromptComposition, resolvePromptComposition } from "./prompt-composition";

const library = createDefaultPromptStudioLibrary();
library.platforms.wechat = {
  article_main: "PLATFORM",
  article_format: "FORMAT",
  article_repair: "REPAIR_ONLY",
  polishLevel: 0.75,
};
library.personas["ai-developer"] = {
  ...library.personas["ai-developer"],
  prompt: "PERSONA",
};
library.recipes["ai-developer:wechat"] = {
  instruction: "RECIPE",
  skillIds: ["second-skill", "first-skill"],
};

const skills = [
  contentSkill("second-skill", "SECOND_SKILL", 20),
  contentSkill("first-skill", "FIRST_SKILL", 10),
];

test("composes platform persona recipe skills and format in the fixed order", () => {
  const result = composePromptComposition({
    library,
    personaId: "ai-developer",
    platformId: "wechat",
    skills,
  });

  const system = result.systemPrompt;
  assert.ok(system.indexOf("PLATFORM") < system.indexOf("PERSONA"));
  assert.ok(system.indexOf("PERSONA") < system.indexOf("RECIPE"));
  assert.ok(system.indexOf("RECIPE") < system.indexOf("FIRST_SKILL"));
  assert.ok(system.indexOf("FIRST_SKILL") < system.indexOf("SECOND_SKILL"));
  assert.ok(system.indexOf("SECOND_SKILL") < system.indexOf("FORMAT"));
  assert.ok(system.indexOf("FORMAT") < system.indexOf("0.75"));
  assert.equal(result.repairPrompt, "REPAIR_ONLY");
});

test("keeps empty recipe instructions out of the composition", () => {
  const withoutInstruction = structuredClone(library);
  withoutInstruction.recipes["ai-developer:wechat"].instruction = "   ";
  withoutInstruction.recipes["ai-developer:wechat"].skillIds = [];

  const result = composePromptComposition({
    library: withoutInstruction,
    personaId: "ai-developer",
    platformId: "wechat",
    skills: [],
  });

  assert.equal(result.modules.some((module) => module.kind === "recipe"), false);
  assert.doesNotMatch(result.systemPrompt, /RECIPE/);
});

test("resolves recipe-selected skills and platform output format", async () => {
  const result = await resolvePromptComposition({
    library: createDefaultPromptStudioLibrary(),
    personaId: "ai-developer",
    platformId: "wechat",
  });

  assert.equal(result.outputFormat, "markdown");
  assert.match(result.systemPrompt, /CONTENT_SKILL id="wechat-gzh-compatible-article"/);
});

test("rejects Skills that do not exactly match the selected recipe", () => {
  assert.throws(() => composePromptComposition({
    library,
    personaId: "ai-developer",
    platformId: "wechat",
    skills: [skills[0]],
  }), /first-skill.*second-skill|second-skill.*first-skill/);
});

test("rejects a Skill that does not support the target platform", () => {
  const incompatible = contentSkill("second-skill", "SECOND_SKILL", 20, "plain_text", ["xiaohongshu"]);

  assert.throws(() => composePromptComposition({
    library,
    personaId: "ai-developer",
    platformId: "wechat",
    skills: [skills[1], incompatible],
  }), /second-skill.*wechat/);
});

test("rejects conflicting output formats instead of selecting the first Skill", () => {
  const conflicting = contentSkill("second-skill", "SECOND_SKILL", 20, "plain_text");

  assert.throws(() => composePromptComposition({
    library,
    personaId: "ai-developer",
    platformId: "wechat",
    skills: [skills[1], conflicting],
  }), /first-skill.*second-skill|second-skill.*first-skill/);
});

test("rejects a missing recipe with persona and platform context", () => {
  const incomplete = structuredClone(library) as unknown as typeof library;
  Reflect.deleteProperty(incomplete.recipes, "ai-developer:wechat");

  assert.throws(() => composePromptComposition({
    library: incomplete,
    personaId: "ai-developer",
    platformId: "wechat",
    skills: [],
  }), /ai-developer.*wechat/);
});

function contentSkill(
  id: string,
  instructions: string,
  priority = 0,
  outputFormat: "markdown" | "plain_text" = "markdown",
  platforms: ContentSkill["manifest"]["platforms"] = ["wechat"],
): ContentSkill {
  return {
    directory: "/fixture",
    instructions,
    manifest: {
      id,
      name: id,
      description: id,
      version: 1,
      platforms,
      priority,
      entry: "SKILL.md",
      outputFormat,
      capability: "article-guidance",
      source: {
        url: "https://example.com/skill",
        license: "MIT",
        mode: "original",
      },
    },
  };
}
