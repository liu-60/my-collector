import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import test from "node:test";
import { interleaveCollectedImages, interleaveMarkdownImages } from "./article-formatting";
import { generatePlatformArtifacts } from "./automation-runner";
import { collectorItemSchema } from "./types";

const markdown = `# 一篇真正有排版的文章

这是开场导语，用来说明文章为什么值得继续阅读。

## 第一部分

第一部分正文，解释核心事实和背景。

## 第二部分

第二部分正文，给出判断与行动建议。`;

test("long-form platforms copy old images into their artifact and interleave them", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-article-images-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const oldDir = path.join(root, "old");
  const outputDir = path.join(root, "platforms", "wechat");
  await fs.mkdir(oldDir, { recursive: true });
  await fs.mkdir(outputDir, { recursive: true });
  const imagePaths = await Promise.all(["first.png", "second.jpg"].map(async (name) => {
    const imagePath = path.join(oldDir, name);
    await sharp(
      randomBytes(256 * 256 * 3),
      { raw: { width: 256, height: 256, channels: 3 } },
    )[name.endsWith(".jpg") ? "jpeg" : "png"]({ quality: 100 }).toFile(imagePath);
    return imagePath;
  }));
  const smallImagePath = path.join(oldDir, "small.png");
  await sharp({
    create: { width: 8, height: 8, channels: 4, background: "#123456" },
  }).png().toFile(smallImagePath);
  const markdownPath = path.join(outputDir, "article.md");
  await fs.writeFile(markdownPath, markdown, "utf8");

  const result = await interleaveCollectedImages({
    platform: "wechat",
    generated: { title: "标题", markdown, markdownPath, imagePrompt: "封面", contentFormat: "markdown" },
    outputDir,
    oldDir,
    sourceImagePaths: [...imagePaths, smallImagePath],
  });

  assert.match(result.markdown, /!\[采集配图 1\]\(article-images\/01\.png\)/);
  assert.match(result.markdown, /!\[采集配图 2\]\(article-images\/02\.jpg\)/);
  assert.ok(result.markdown.indexOf("01.png") < result.markdown.indexOf("第二部分"));
  await fs.access(path.join(outputDir, "article-images", "01.png"));
  await fs.access(path.join(outputDir, "article-images", "02.jpg"));
  await assert.rejects(fs.access(path.join(outputDir, "article-images", "03.png")));
  assert.equal(await fs.readFile(markdownPath, "utf8"), `${result.markdown}\n`);
});

test("plain-text platforms stay unchanged and do not copy inline images", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-plain-images-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const oldDir = path.join(root, "old");
  const outputDir = path.join(root, "platforms", "xiaohongshu");
  await fs.mkdir(oldDir, { recursive: true });
  await fs.mkdir(outputDir, { recursive: true });
  const markdownPath = path.join(outputDir, "article.txt");
  const plainText = "纯文本标题\n\n纯文本正文";
  await fs.writeFile(markdownPath, plainText, "utf8");

  const generated = { title: "标题", markdown: plainText, markdownPath, imagePrompt: "封面", contentFormat: "plain_text" as const };
  const result = await interleaveCollectedImages({
    platform: "xiaohongshu",
    generated,
    outputDir,
    oldDir,
    sourceImagePaths: [path.join(oldDir, "missing.png")],
  });

  assert.equal(result, generated);
  await assert.rejects(fs.access(path.join(outputDir, "article-images")));
});

test("platform artifact generation passes captured old images through the formatter", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-artifact-images-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const oldDir = path.join(root, "old");
  const outputDir = path.join(root, "platforms", "toutiao");
  await fs.mkdir(oldDir, { recursive: true });
  const sourceImage = path.join(oldDir, "source.png");
  await sharp(randomBytes(256 * 256 * 3), {
    raw: { width: 256, height: 256, channels: 3 },
  }).png({ compressionLevel: 0 }).toFile(sourceImage);
  const item = collectorItemSchema.parse({
    id: "image-item",
    number: 1,
    url: "https://example.com/article",
    source: "third_party",
    collectedAt: new Date(0).toISOString(),
    status: "processing",
    artifactUrl: root,
    telegramMessageId: 0,
    telegramChatId: 0,
  });

  const result = await generatePlatformArtifacts({
    item,
    platforms: ["toutiao"],
    sourceMarkdown: markdown,
    sourceImagePaths: [sourceImage],
    oldDir,
    outputDirFor: () => outputDir,
    generateArticle: async ({ outputDir: articleDir }) => {
      await fs.mkdir(articleDir, { recursive: true });
      const markdownPath = path.join(articleDir, "article.md");
      await fs.writeFile(markdownPath, markdown, "utf8");
      return { title: "标题", markdown, markdownPath, imagePrompt: "封面", contentFormat: "markdown" };
    },
    generateCover: async ({ outputDir: articleDir }) => {
      const cover = path.join(articleDir, "cover.png");
      await fs.writeFile(cover, "cover", "utf8");
      return cover;
    },
    saveItem: async () => undefined,
  });

  assert.match(await fs.readFile(result.platformArtifacts.toutiao!.markdownPath, "utf8"), /article-images\/01\.png/);
});

test("interleaving never inserts an image inside a fenced code block", () => {
  const source = `# Title

Opening paragraph.

\`\`\`ts
const first = true;

const second = true;
\`\`\`

Closing paragraph.`;
  const result = interleaveMarkdownImages(source, ["article-images/01.png"]);
  const fenceEnd = result.lastIndexOf("```");
  assert.ok(result.indexOf("article-images/01.png") > fenceEnd);
});

test("a rerun without accepted source images removes managed article images and references", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-article-images-reset-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const oldDir = path.join(root, "old");
  const outputDir = path.join(root, "platforms", "wechat");
  const managedDir = path.join(outputDir, "article-images");
  await fs.mkdir(managedDir, { recursive: true });
  await fs.writeFile(path.join(managedDir, "01.png"), "stale", "utf8");
  const markdownPath = path.join(outputDir, "article.md");
  const staleMarkdown = `${markdown}\n\n![采集配图 1](article-images/01.png)`;
  await fs.writeFile(markdownPath, staleMarkdown, "utf8");

  const result = await interleaveCollectedImages({
    platform: "wechat",
    generated: { title: "标题", markdown: staleMarkdown, markdownPath, imagePrompt: "封面", contentFormat: "markdown" },
    outputDir,
    oldDir,
    sourceImagePaths: [],
  });

  assert.doesNotMatch(result.markdown, /article-images\/01\.png/);
  await assert.rejects(fs.access(managedDir));
});
