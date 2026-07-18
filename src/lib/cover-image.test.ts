import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import test from "node:test";
import { generatePlatformArtifacts } from "./automation-runner";
import { clearManagedCoverFiles, copyLargestImageToCover, MIN_COLLECTED_IMAGE_BYTES } from "./cover-image";
import { collectorItemSchema, type CollectorItem } from "./types";

test("largest captured image replaces stale managed covers", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-cover-"));
  const oldDir = path.join(root, "old");
  const outputDir = path.join(root, "new");
  try {
    await fs.mkdir(oldDir);
    await fs.mkdir(outputDir);
    const small = path.join(oldDir, "small.jpg");
    const large = path.join(oldDir, "large.png");
    const invalid = path.join(oldDir, "invalid.jpg");
    const smallImage = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } },
    }).jpeg().toBuffer();
    const largeImage = await sharp(Buffer.from(Array.from({ length: 256 * 256 * 3 }, (_, index) => index % 251)), {
      raw: { width: 256, height: 256, channels: 3 },
    }).png({ compressionLevel: 0 }).toBuffer();
    await fs.writeFile(small, smallImage);
    await fs.writeFile(large, largeImage);
    await fs.writeFile(invalid, Buffer.alloc(10_000, "<html>error</html>"));
    await fs.writeFile(path.join(outputDir, "generated-cover.png"), Buffer.alloc(5, 3));

    await clearManagedCoverFiles(outputDir);
    const cover = await copyLargestImageToCover([small, invalid, large], outputDir);

    assert.equal(path.basename(cover), "collected-cover.png");
    assert.equal((await fs.stat(cover)).size, largeImage.length);
    await assert.rejects(fs.access(path.join(outputDir, "generated-cover.png")));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("cover extension follows the decoded image format", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-cover-format-"));
  const outputDir = path.join(root, "new");
  try {
    const disguisedPng = path.join(root, "largest.jpg");
    await fs.writeFile(disguisedPng, await sharp(
      Buffer.from(Array.from({ length: 256 * 256 * 3 }, (_, index) => (index * 17) % 251)),
      { raw: { width: 256, height: 256, channels: 3 } },
    ).png({ compressionLevel: 0 }).toBuffer());

    const cover = await copyLargestImageToCover([disguisedPng], outputDir);

    assert.equal(path.basename(cover), "collected-cover.png");
    assert.equal((await sharp(cover).metadata()).format, "png");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("a failed platform does not prevent later platforms from generating independent assets", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-platform-generation-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const sourceImage = await sharp(
    Buffer.from(Array.from({ length: 256 * 256 * 3 }, (_, index) => (index * 13) % 251)),
    { raw: { width: 256, height: 256, channels: 3 } },
  ).png({ compressionLevel: 0 }).toBuffer();
  const sourceImagePath = path.join(root, "source.png");
  await fs.writeFile(sourceImagePath, sourceImage);
  const item = collectorItemSchema.parse({
    id: "item-1",
    number: 1,
    url: "https://example.com/article",
    source: "third_party",
    collectedAt: new Date(0).toISOString(),
    status: "processing",
    artifactUrl: root,
    telegramMessageId: 0,
    telegramChatId: 0,
  });
  const saved: CollectorItem[] = [];

  const result = await generatePlatformArtifacts({
    item,
    platforms: ["wechat", "toutiao"],
    sourceMarkdown: "# source",
    oldDir: root,
    outputDirFor: (platform) => path.join(root, platform),
    generateArticle: async ({ platform, outputDir }) => {
      if (platform === "wechat") throw new Error("wechat generation failed");
      await fs.mkdir(outputDir, { recursive: true });
      const markdownPath = path.join(outputDir, "article.md");
      await fs.writeFile(markdownPath, "# toutiao\n", "utf8");
      return {
        title: "toutiao",
        markdown: "# toutiao",
        markdownPath,
        imagePrompt: "cover",
      };
    },
    generateCover: async ({ outputDir }) => copyLargestImageToCover([sourceImagePath], outputDir),
    saveItem: async (updated) => {
      saved.push(updated);
    },
  });

  assert.equal(result.status, "failed");
  assert.equal(result.platformArtifacts.wechat?.generationStatus, "failed");
  assert.equal(result.platformArtifacts.wechat?.errorMessage, "wechat generation failed");
  assert.equal(result.platformArtifacts.toutiao?.generationStatus, "generated");
  assert.equal(result.platformArtifacts.toutiao?.errorMessage, "");
  const toutiaoCover = result.platformArtifacts.toutiao?.coverImagePath || "";
  assert.equal(path.basename(toutiaoCover), "collected-cover.png");
  assert.equal((await fs.stat(toutiaoCover)).size, sourceImage.length);
  assert.ok(saved.some((entry) => entry.platformArtifacts.wechat?.generationStatus === "failed"));
  assert.ok(saved.some((entry) => entry.platformArtifacts.toutiao?.generationStatus === "generated"));
});

test("an uncreatable platform directory does not prevent the next platform", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-platform-dir-failure-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const blockedPath = path.join(root, "wechat");
  await fs.writeFile(blockedPath, "not a directory", "utf8");
  const item = collectorItemSchema.parse({
    id: "item-dir-failure",
    number: 2,
    url: "https://example.com/article",
    source: "third_party",
    collectedAt: new Date(0).toISOString(),
    status: "processing",
    artifactUrl: root,
    telegramMessageId: 0,
    telegramChatId: 0,
  });
  const generatedPlatforms: string[] = [];

  const result = await generatePlatformArtifacts({
    item,
    platforms: ["wechat", "toutiao"],
    sourceMarkdown: "# source",
    oldDir: root,
    outputDirFor: (platform) => platform === "wechat" ? blockedPath : path.join(root, platform),
    generateArticle: async ({ platform, outputDir }) => {
      generatedPlatforms.push(platform);
      const markdownPath = path.join(outputDir, "article.md");
      await fs.writeFile(markdownPath, "# generated", "utf8");
      return { title: platform, markdown: "# generated", markdownPath, imagePrompt: "cover" };
    },
    generateCover: async ({ outputDir }) => {
      const cover = path.join(outputDir, "cover.png");
      await fs.writeFile(cover, "image", "utf8");
      return cover;
    },
    saveItem: async () => undefined,
  });

  assert.deepEqual(generatedPlatforms, ["toutiao"]);
  assert.equal(result.platformArtifacts.wechat?.generationStatus, "failed");
  assert.match(result.platformArtifacts.wechat?.errorMessage || "", /EEXIST/);
  assert.equal(result.platformArtifacts.toutiao?.generationStatus, "generated");
});

test("cover fallback rejects decodable captured images below 20 KiB", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-cover-min-size-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const small = path.join(root, "small.png");
  await sharp({
    create: { width: 16, height: 16, channels: 4, background: "#1677ff" },
  }).png().toFile(small);
  assert.ok((await fs.stat(small)).size < MIN_COLLECTED_IMAGE_BYTES);

  await assert.rejects(
    () => copyLargestImageToCover([small], path.join(root, "new")),
    /无图片可用/,
  );
});

test("one item persona snapshot is used for every requested platform artifact", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-platform-persona-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const item = collectorItemSchema.parse({
    id: "item-persona",
    number: 3,
    url: "https://example.com/article",
    source: "third_party",
    collectedAt: new Date(0).toISOString(),
    status: "processing",
    artifactUrl: root,
    personaId: "side-hustle",
    telegramMessageId: 0,
    telegramChatId: 0,
  });
  const seenPersonaIds: string[] = [];

  await generatePlatformArtifacts({
    item,
    platforms: ["xiaohongshu", "toutiao"],
    sourceMarkdown: "# source",
    oldDir: root,
    outputDirFor: (platform) => path.join(root, platform),
    generateArticle: async ({ platform, outputDir, personaId }) => {
      seenPersonaIds.push(personaId);
      await fs.mkdir(outputDir, { recursive: true });
      const markdownPath = path.join(outputDir, "article.md");
      await fs.writeFile(markdownPath, `# ${platform}`, "utf8");
      return { title: platform, markdown: `# ${platform}`, markdownPath, imagePrompt: "cover" };
    },
    generateCover: async ({ outputDir }) => {
      const cover = path.join(outputDir, "cover.png");
      await fs.writeFile(cover, "image", "utf8");
      return cover;
    },
    saveItem: async () => undefined,
  });

  assert.deepEqual(seenPersonaIds, ["side-hustle", "side-hustle"]);
});

test("legacy generation removes stale platform artifacts outside the active platform set", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-active-platform-artifacts-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const item = collectorItemSchema.parse({
    id: "legacy-active-platforms",
    number: 4,
    url: "https://example.com/article",
    source: "third_party",
    collectedAt: new Date(0).toISOString(),
    status: "processing",
    artifactUrl: root,
    telegramMessageId: 0,
    telegramChatId: 0,
    platformArtifacts: {
      wechat: { dir: path.join(root, "wechat"), generationStatus: "generated", publishStatus: "not_started" },
    },
  });

  const result = await generatePlatformArtifacts({
    item,
    platforms: ["toutiao"],
    sourceMarkdown: "# source",
    oldDir: root,
    outputDirFor: (platform) => path.join(root, platform),
    generateArticle: async ({ outputDir }) => {
      await fs.mkdir(outputDir, { recursive: true });
      const markdownPath = path.join(outputDir, "article.md");
      await fs.writeFile(markdownPath, "# toutiao", "utf8");
      return { title: "toutiao", markdown: "# toutiao", markdownPath, imagePrompt: "cover" };
    },
    generateCover: async ({ outputDir }) => {
      const cover = path.join(outputDir, "cover.png");
      await fs.writeFile(cover, "image", "utf8");
      return cover;
    },
    saveItem: async () => undefined,
  });

  assert.deepEqual(Object.keys(result.platformArtifacts), ["toutiao"]);
});
