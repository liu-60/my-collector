import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ensurePublishTitles } from "./publish-title-repair";
import { collectorItemSchema } from "./types";

async function createArticle() {
  const newDir = await fs.mkdtemp(path.join(os.tmpdir(), "collector-title-repair-"));
  const newMarkdownPath = path.join(newDir, "article.md");
  await fs.writeFile(newMarkdownPath, "# 原始文章标题\n\n这是文章正文。", "utf8");
  return {
    newDir,
    newMarkdownPath,
    item: collectorItemSchema.parse({
      id: "item-title-repair",
      number: 1,
      url: "https://example.com/article",
      source: "third_party",
      collectedAt: new Date().toISOString(),
      status: "pending_publish",
      artifactUrl: "",
      newDir,
      newMarkdownPath,
      telegramMessageId: 1,
      telegramChatId: 1,
    }),
  };
}

test("missing platform titles are generated once before publishing", async (t) => {
  const article = await createArticle();
  t.after(() => fs.rm(article.newDir, { recursive: true, force: true }));
  let calls = 0;

  const result = await ensurePublishTitles({
    item: article.item,
    platforms: ["toutiao", "baijiahao", "wechat"],
    generate: async (input) => {
      calls += 1;
      assert.equal(input.articleTitle, "原始文章标题");
      assert.match(input.articleMarkdown, /这是文章正文/);
      return {
        shortTitle: "自动发布标题测试",
        wechatTitle: "微信公众号自动发布标题生成方案确保语义完整可靠并降低失败概率",
      };
    },
  });

  assert.equal(calls, 1);
  assert.equal(result.repaired, true);
  assert.equal(result.item.platformTitles.toutiao, "自动发布标题测试");
  assert.equal(result.item.platformTitles.baijiahao, "自动发布标题测试");
  assert.equal(result.item.platformTitles.wechat, "微信公众号自动发布标题生成方案确保语义完整可靠并降低失败概率");
});

test("valid platform titles do not call the LLM again", async (t) => {
  const article = await createArticle();
  t.after(() => fs.rm(article.newDir, { recursive: true, force: true }));
  const item = {
    ...article.item,
    platformTitles: {
      toutiao: "自动发布标题测试",
      baijiahao: "自动发布标题测试",
      wechat: "微信公众号自动发布标题生成方案确保语义完整可靠并降低失败概率",
    },
  };

  const result = await ensurePublishTitles({
    item,
    platforms: ["toutiao", "baijiahao", "wechat"],
    generate: async () => {
      throw new Error("LLM should not be called");
    },
  });

  assert.equal(result.repaired, false);
  assert.deepEqual(result.item.platformTitles, item.platformTitles);
});

test("invalid explicit override is replaced by a generated title", async (t) => {
  const article = await createArticle();
  t.after(() => fs.rm(article.newDir, { recursive: true, force: true }));

  const result = await ensurePublishTitles({
    item: article.item,
    platforms: ["toutiao"],
    overrides: { toutiao: "太短" },
    generate: async () => ({
      shortTitle: "自动修复标题长度",
      wechatTitle: "微信公众号自动发布标题生成方案确保语义完整可靠并降低失败概率",
    }),
  });

  assert.equal(result.overrides.toutiao, "自动修复标题长度");
  assert.equal(result.item.platformTitles.toutiao, "自动修复标题长度");
});

test("a stale readable markdown path outside newDir is ignored", async (t) => {
  const article = await createArticle();
  const staleDir = await fs.mkdtemp(path.join(os.tmpdir(), "collector-stale-title-"));
  const stalePath = path.join(staleDir, "other.md");
  await fs.writeFile(stalePath, "# 另一篇文章\n\n不应读取。", "utf8");
  t.after(() => fs.rm(article.newDir, { recursive: true, force: true }));
  t.after(() => fs.rm(staleDir, { recursive: true, force: true }));

  await ensurePublishTitles({
    item: { ...article.item, newMarkdownPath: stalePath },
    platforms: ["toutiao"],
    generate: async (input) => {
      assert.equal(input.articleTitle, "原始文章标题");
      return {
        shortTitle: "自动修复标题长度",
        wechatTitle: "微信公众号自动发布标题生成方案确保语义完整可靠并降低失败概率",
      };
    },
  });
});

test("repairs a title from the requested platform artifact directory", async (t) => {
  const article = await createArticle();
  t.after(() => fs.rm(article.newDir, { recursive: true, force: true }));
  const item = {
    ...article.item,
    newDir: "",
    newMarkdownPath: "",
    platformArtifacts: {
      toutiao: {
        dir: article.newDir,
        markdownPath: article.newMarkdownPath,
        imagePrompt: "",
        coverImagePath: "",
        title: "",
        generationStatus: "generated" as const,
        publishStatus: "not_started",
        errorMessage: "",
      },
    },
  };

  const result = await ensurePublishTitles({
    item,
    platforms: ["toutiao"],
    generate: async (input) => {
      assert.equal(input.articleTitle, "原始文章标题");
      return { shortTitle: "独立平台修复标题", wechatTitle: "微信标题生成用于满足接口长度约束但本次不会写入头条号平台记录" };
    },
  });
  assert.equal(result.item.platformTitles.toutiao, "独立平台修复标题");
});

test("repairs distinct platform artifacts from their own articles", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-distinct-title-repair-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const toutiaoDir = path.join(root, "toutiao");
  const wechatDir = path.join(root, "wechat");
  await fs.mkdir(toutiaoDir);
  await fs.mkdir(wechatDir);
  await fs.writeFile(path.join(toutiaoDir, "article.md"), "# 头条独立原文\n\n正文", "utf8");
  await fs.writeFile(path.join(wechatDir, "article.md"), "# 微信独立原文\n\n正文", "utf8");
  const item = collectorItemSchema.parse({
    ...legacyItemForDistinctArtifacts(),
    platformArtifacts: {
      toutiao: { dir: toutiaoDir, generationStatus: "generated", publishStatus: "not_started" },
      wechat: { dir: wechatDir, generationStatus: "generated", publishStatus: "not_started" },
    },
  });
  const seen: string[] = [];

  const result = await ensurePublishTitles({
    item,
    platforms: ["toutiao", "wechat"],
    generate: async ({ articleTitle }) => {
      seen.push(articleTitle);
      return articleTitle.startsWith("头条")
        ? { shortTitle: "头条平台独立修复标题", wechatTitle: "微信标题占位内容长度满足生成接口要求但不会用于当前头条记录" }
        : { shortTitle: "短标题占位内容", wechatTitle: "微信平台独立修复标题需要达到二十六个以上字符并保持语义完整可靠" };
    },
  });

  assert.deepEqual(seen, ["头条独立原文", "微信独立原文"]);
  assert.equal(result.item.platformTitles.toutiao, "头条平台独立修复标题");
  assert.match(result.item.platformTitles.wechat, /^微信平台独立修复标题/);
});

function legacyItemForDistinctArtifacts() {
  return {
    id: "distinct-artifacts",
    number: 9,
    url: "https://example.com/distinct",
    source: "third_party" as const,
    collectedAt: "2026-07-11T00:00:00.000Z",
    status: "pending_publish" as const,
    artifactUrl: "",
    telegramMessageId: 1,
    telegramChatId: 1,
  };
}
