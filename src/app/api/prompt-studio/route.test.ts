import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultPromptStudioLibrary } from "@/lib/prompt-studio";
import {
  createPromptStudioRouteHandlers,
} from "./route";
import {
  createPromptStudioPreviewHandler,
} from "./preview/route";
import { ContentSkillValidationError } from "@/lib/content-skills";
import type { TelegramBotBinding } from "@/lib/telegram-bots";

const library = createDefaultPromptStudioLibrary();
const binding: TelegramBotBinding = {
  key: "writer-bot",
  tokenEnv: "TELEGRAM_WRITER_TOKEN",
  token: "123456:secret-token",
  expectedBotId: 123456,
  allowedChatIds: [9001],
  personaId: "ai-developer",
  platforms: ["wechat", "toutiao"],
};

test("GET returns a prompt library and credential-free bot summaries", async () => {
  const handlers = createPromptStudioRouteHandlers({
    getLibrary: async () => library,
    setLibrary: async () => {
      throw new Error("not expected");
    },
    loadBindings: async () => [binding],
    listSkills: async () => [],
  });

  const response = await handlers.get();
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(payload.bots, [{
    key: "writer-bot",
    expectedBotId: 123456,
    personaId: "ai-developer",
    platforms: ["wechat", "toutiao"],
  }]);
  assert.doesNotMatch(JSON.stringify(payload), /secret-token|tokenEnv|allowedChatIds/i);
});

test("PUT rejects fields outside the library envelope", async () => {
  let saved = false;
  const handlers = createPromptStudioRouteHandlers({
    getLibrary: async () => library,
    setLibrary: async () => {
      saved = true;
      return library;
    },
    loadBindings: async () => [binding],
    listSkills: async () => [],
  });

  const response = await handlers.put(jsonRequest({
    library,
    bot: { token: "must-not-be-accepted" },
  }));

  assert.equal(response.status, 400);
  assert.equal(saved, false);
});

test("PUT rejects duplicate Skill ids before saving the library", async () => {
  let saved = false;
  const handlers = createPromptStudioRouteHandlers({
    getLibrary: async () => library,
    setLibrary: async () => {
      saved = true;
      return library;
    },
    loadBindings: async () => [binding],
    listSkills: async () => [],
  });
  const duplicateSkillLibrary = structuredClone(library);
  duplicateSkillLibrary.recipes["ai-developer:wechat"].skillIds = [
    "wechat-gzh-compatible-article",
    "wechat-gzh-compatible-article",
  ];

  const response = await handlers.put(jsonRequest({ library: duplicateSkillLibrary }));

  assert.equal(response.status, 400);
  assert.equal(saved, false);
});

test("PUT returns a fixed 5xx response for persistence failures", async () => {
  const handlers = createPromptStudioRouteHandlers({
    getLibrary: async () => library,
    setLibrary: async () => {
      throw new Error("redis://secret-host:6379 unavailable");
    },
    loadBindings: async () => [binding],
    listSkills: async () => [],
  });

  const response = await handlers.put(jsonRequest({ library }));
  const payload = await response.json();

  assert.equal(response.status, 500);
  assert.equal(payload.error, "无法保存提示词工作台配置。");
  assert.doesNotMatch(JSON.stringify(payload), /secret-host|redis/i);
});

test("PUT keeps expected Skill validation failures in the 4xx range", async () => {
  const handlers = createPromptStudioRouteHandlers({
    getLibrary: async () => library,
    setLibrary: async () => {
      throw new ContentSkillValidationError("unknown Skill selected");
    },
    loadBindings: async () => [binding],
    listSkills: async () => [],
  });

  const response = await handlers.put(jsonRequest({ library }));
  const payload = await response.json();

  assert.equal(response.status, 400);
  assert.equal(payload.error, "提示词配置无效。请检查所选 Skills。");
});

test("preview uses the supplied draft library without saving it", async () => {
  let persistedReads = 0;
  let resolvedLibrary: unknown;
  const preview = createPromptStudioPreviewHandler({
    getLibrary: async () => {
      persistedReads += 1;
      return library;
    },
    loadBindings: async () => [binding],
    resolveComposition: async (input) => {
      resolvedLibrary = input.library;
      return {
        systemPrompt: "assembled",
        repairPrompt: "repair",
        modules: [],
        outputFormat: "markdown",
      };
    },
  });
  const draftLibrary = structuredClone(library);
  draftLibrary.personas["ai-developer"].prompt = "DRAFT_PERSONA";

  const response = await preview(jsonRequest({
    botKey: "writer-bot",
    platformId: "wechat",
    library: draftLibrary,
  }));

  assert.equal(response.status, 200);
  assert.equal(persistedReads, 0);
  assert.deepEqual(resolvedLibrary, draftLibrary);
  assert.equal((await response.json()).composition.systemPrompt, "assembled");
});

test("preview rejects a platform that is not mapped to the selected bot", async () => {
  const preview = createPromptStudioPreviewHandler({
    getLibrary: async () => library,
    loadBindings: async () => [binding],
    resolveComposition: async () => {
      throw new Error("not expected");
    },
  });

  const response = await preview(jsonRequest({
    botKey: "writer-bot",
    platformId: "baijiahao",
  }));

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /不属于/);
});

test("preview returns a fixed 5xx response for dependency failures", async () => {
  const preview = createPromptStudioPreviewHandler({
    getLibrary: async () => {
      throw new Error("redis://secret-host:6379 unavailable");
    },
    loadBindings: async () => [binding],
    resolveComposition: async () => {
      throw new Error("not expected");
    },
  });

  const response = await preview(jsonRequest({
    botKey: "writer-bot",
    platformId: "wechat",
  }));
  const payload = await response.json();

  assert.equal(response.status, 500);
  assert.equal(payload.error, "无法生成提示词预览。");
  assert.doesNotMatch(JSON.stringify(payload), /secret-host|redis/i);
});

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/prompt-studio", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
