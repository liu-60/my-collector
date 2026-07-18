import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { generatePlatformArtifacts } from "./automation-runner";
import { collectorItemSchema } from "./types";

test("persists generated article quality fields on the platform artifact", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-artifact-quality-"));
  const item = collectorItemSchema.parse({
    id: "quality-item",
    number: 1,
    url: "https://example.com/article",
    source: "third_party",
    collectedAt: "2026-07-18T00:00:00.000Z",
    status: "processing",
    artifactUrl: "",
    telegramMessageId: 1,
    telegramChatId: 1,
  });

  try {
    const result = await generatePlatformArtifacts({
      item,
      platforms: ["wechat"],
      sourceMarkdown: "# 来源",
      oldDir: root,
      outputDirFor: () => root,
      generateArticle: async () => {
        const markdownPath = path.join(root, "article.md");
        await fs.writeFile(markdownPath, "# 标题\n", "utf8");
        return {
          title: "标题",
          markdown: "# 标题",
          markdownPath,
          imagePrompt: "封面",
          qualityScore: 92,
          qualityIssues: [{ code: "weak-structure", message: "结构较弱", penalty: 25 }],
          qualityRevisionCount: 1,
        };
      },
      generateCover: async () => path.join(root, "cover.png"),
      saveItem: async () => undefined,
    });

    assert.equal(result.platformArtifacts.wechat?.qualityScore, 92);
    assert.equal(result.platformArtifacts.wechat?.qualityRevisionCount, 1);
    assert.deepEqual(result.platformArtifacts.wechat?.qualityIssues, [
      { code: "weak-structure", message: "结构较弱", penalty: 25 },
    ]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("keeps quality fields absent when a compatible generator did not score the article", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-artifact-no-quality-"));
  const item = collectorItemSchema.parse({
    id: "no-quality-item", number: 1, url: "https://example.com/article", source: "third_party",
    collectedAt: "2026-07-18T00:00:00.000Z", status: "processing", artifactUrl: "", telegramMessageId: 1, telegramChatId: 1,
  });
  try {
    const result = await generatePlatformArtifacts({
      item, platforms: ["wechat"], sourceMarkdown: "# 来源", oldDir: root, outputDirFor: () => root,
      generateArticle: async () => ({ title: "标题", markdown: "# 标题", markdownPath: path.join(root, "article.md"), imagePrompt: "封面" }),
      generateCover: async () => path.join(root, "cover.png"), saveItem: async () => undefined,
    });
    assert.equal(result.platformArtifacts.wechat?.qualityScore, undefined);
    assert.equal(result.platformArtifacts.wechat?.qualityIssues, undefined);
    assert.equal(result.platformArtifacts.wechat?.qualityRevisionCount, undefined);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
