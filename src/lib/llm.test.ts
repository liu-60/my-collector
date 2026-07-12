import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  generateArticleWithCompletion,
  generatePlatformTitlesWithCompletion,
  parsePlatformTitles,
} from "./llm";
import {
  DEFAULT_PLATFORM_PROMPTS,
  setPlatformPromptLibrary,
  type PlatformPromptLibrary,
} from "./prompt";

test("platform titles enforce short and WeChat length bands", () => {
  const result = parsePlatformTitles(JSON.stringify({
    shortTitle: "短".repeat(25),
    wechatTitle: "微".repeat(26),
  }));
  assert.equal(Array.from(result.shortTitle).length, 25);
  assert.equal(Array.from(result.wechatTitle).length, 26);
  assert.throws(
    () => parsePlatformTitles(JSON.stringify({ shortTitle: "短".repeat(26), wechatTitle: "微".repeat(25) })),
    /短标题应为 8-25 字.*微信标题应为 26-35 字/,
  );
});

test("invalid title output is sent back to the LLM for regeneration", async () => {
  const prompts: string[] = [];
  const result = await generatePlatformTitlesWithCompletion(
    { articleTitle: "原始标题", articleMarkdown: "# 原始标题\n\n正文" },
    async (messages, attempt) => {
      prompts.push(messages[0].content);
      return attempt === 1
        ? JSON.stringify({ shortTitle: "太短", wechatTitle: "也太短" })
        : JSON.stringify({ shortTitle: "自动发布标题测试", wechatTitle: "微信公众号自动发布标题生成方案确保语义完整可靠并降低失败概率" });
    },
  );
  assert.equal(result.shortTitle, "自动发布标题测试");
  assert.match(prompts[1], /上一次输出不合规/);
});

test("transient title LLM request failures are retried", async () => {
  let attempts = 0;
  const result = await generatePlatformTitlesWithCompletion(
    { articleTitle: "原始标题", articleMarkdown: "# 原始标题\n\n正文" },
    async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("LLM request timed out");
      return JSON.stringify({
        shortTitle: "自动发布标题测试",
        wechatTitle: "微信公众号自动发布标题生成方案确保语义完整可靠并降低失败概率",
      });
    },
  );

  assert.equal(attempts, 2);
  assert.equal(result.shortTitle, "自动发布标题测试");
});

test("article generation and repair use only the requested platform prompts", async () => {
  const library: PlatformPromptLibrary = structuredClone(DEFAULT_PLATFORM_PROMPTS);
  library.x = {
    article_main: "X_MAIN_ONLY",
    article_format: "X_FORMAT_ONLY",
    article_repair: "X_REPAIR_ONLY",
    polishLevel: 0.25,
    skillIds: [],
  };
  library.wechat = {
    article_main: "WECHAT_MAIN_FORBIDDEN",
    article_format: "WECHAT_FORMAT_FORBIDDEN",
    article_repair: "WECHAT_REPAIR_FORBIDDEN",
    polishLevel: 0.95,
    skillIds: [],
  };

  await withFakeRedis(async () => {
    await setPlatformPromptLibrary(library);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-platform-prompt-"));

    try {
      const normalMessages: Array<Array<{ role: "system" | "user"; content: string }>> = [];
      await generateArticleWithCompletion(
        { sourceMarkdown: "# 来源", platform: "x", outputDir: path.join(root, "normal") },
        async (messages) => {
          normalMessages.push(messages);
          return "<ARTICLE>\n# X 正常输出\n\n正文\n</ARTICLE>\n<IMAGE_PROMPT>X 封面</IMAGE_PROMPT>";
        },
      );

      assert.equal(normalMessages.length, 1);
      assertXGenerationSystem(normalMessages[0][0].content);

      const repairMessages: Array<Array<{ role: "system" | "user"; content: string }>> = [];
      await generateArticleWithCompletion(
        { sourceMarkdown: "# 来源", platform: "x", outputDir: path.join(root, "repair") },
        async (messages) => {
          repairMessages.push(messages);
          return repairMessages.length === 1
            ? "缺少要求标签的 X 草稿"
            : "<ARTICLE>\n# X 修复输出\n\n正文\n</ARTICLE>\n<IMAGE_PROMPT>X 修复封面</IMAGE_PROMPT>";
        },
      );

      assert.equal(repairMessages.length, 2);
      assertXGenerationSystem(repairMessages[0][0].content);
      assert.equal(repairMessages[1][0].content, "X_REPAIR_ONLY");
      assert.doesNotMatch(repairMessages[1][0].content, /WECHAT_|0\.95/);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

test("Xiaohongshu loads only its skill and writes a plain-text material", async () => {
  await withFakeRedis(async () => {
    await setPlatformPromptLibrary(structuredClone(DEFAULT_PLATFORM_PROMPTS));
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-xhs-skill-"));

    try {
      const calls: Array<Array<{ role: "system" | "user"; content: string }>> = [];
      const result = await generateArticleWithCompletion(
        { sourceMarkdown: "# 来源\n\n来源事实", platform: "xiaohongshu", outputDir: root },
        async (messages) => {
          calls.push(messages);
          return "<ARTICLE>\n这件事真正值得关注的地方\n\n「先说结论」\n这不是热闹，而是规则正在变化。\n</ARTICLE>\n<IMAGE_PROMPT>红黑高对比竖版知识卡片</IMAGE_PROMPT>";
        },
      );

      assert.equal(calls.length, 1);
      assert.match(calls[0][0].content, /CONTENT_SKILL id="xiaohongshu-mobile-note"/);
      assert.match(calls[0][0].content, /禁止 Markdown/);
      assert.doesNotMatch(calls[0][0].content, /wechat-gzh-compatible-article|公众号兼容文章 Skill/);
      assert.match(calls[0][0].content, /润色程度：0\.1/);
      assert.equal(result.contentFormat, "plain_text");
      assert.match(result.markdownPath, /\.txt$/);
      assert.equal(
        await fs.readFile(result.markdownPath, "utf8"),
        "这件事真正值得关注的地方\n\n「先说结论」\n这不是热闹，而是规则正在变化。\n",
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

test("WeChat loads only its skill, keeps Markdown output, and excludes skills from repair", async () => {
  await withFakeRedis(async () => {
    await setPlatformPromptLibrary(structuredClone(DEFAULT_PLATFORM_PROMPTS));
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-wechat-skill-"));

    try {
      const calls: Array<Array<{ role: "system" | "user"; content: string }>> = [];
      const result = await generateArticleWithCompletion(
        { sourceMarkdown: "# 来源\n\n来源事实", platform: "wechat", outputDir: root },
        async (messages) => {
          calls.push(messages);
          return calls.length === 1
            ? "标签缺失"
            : "<ARTICLE>\n公众号能力升级\n\n## 核心变化\n\n正文\n</ARTICLE>\n<IMAGE_PROMPT>科技感公众号封面</IMAGE_PROMPT>";
        },
      );

      assert.match(calls[0][0].content, /CONTENT_SKILL id="wechat-gzh-compatible-article"/);
      assert.doesNotMatch(calls[0][0].content, /xiaohongshu-mobile-note|小红书移动端笔记 Skill/);
      assert.equal(calls[1][0].content, DEFAULT_PLATFORM_PROMPTS.wechat.article_repair);
      assert.doesNotMatch(calls[1][0].content, /CONTENT_SKILL/);
      assert.equal(result.contentFormat, "markdown");
      assert.match(result.markdownPath, /\.md$/);
      assert.match(await fs.readFile(result.markdownPath, "utf8"), /^# 公众号能力升级\n/);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

test("an explicitly unloaded Xiaohongshu skill stays unloaded while the platform material remains plain text", async () => {
  await withFakeRedis(async () => {
    const library = structuredClone(DEFAULT_PLATFORM_PROMPTS);
    library.xiaohongshu.skillIds = [];
    await setPlatformPromptLibrary(library);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-xhs-no-skill-"));

    try {
      let system = "";
      const result = await generateArticleWithCompletion(
        { sourceMarkdown: "# 来源", platform: "xiaohongshu", outputDir: root },
        async (messages) => {
          system = messages[0].content;
          return "<ARTICLE>\n卸载后的纯文本标题\n\n正文\n</ARTICLE>\n<IMAGE_PROMPT>竖版封面</IMAGE_PROMPT>";
        },
      );

      assert.doesNotMatch(system, /CONTENT_SKILL/);
      assert.equal(result.contentFormat, "plain_text");
      assert.match(result.markdownPath, /\.txt$/);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

function assertXGenerationSystem(system: string) {
  assert.match(system, /X_MAIN_ONLY/);
  assert.match(system, /X_FORMAT_ONLY/);
  assert.match(system, /润色程度：0\.25/);
  assert.doesNotMatch(system, /X_REPAIR_ONLY|WECHAT_|0\.95/);
}

async function withFakeRedis(run: () => Promise<void>) {
  const key = "redisClient";
  const previous = Reflect.get(globalThis, key);
  const values = new Map<string, string>();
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
