import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { publishPlatformArtifacts, resolvePublishDir, writePlatformPublishManifest } from "./platform-publishing";
import { collectorItemSchema } from "./types";

const legacyItem = collectorItemSchema.parse({
  id: "legacy-item",
  number: 42,
  url: "https://example.com/legacy",
  source: "third_party",
  collectedAt: "2026-07-11T00:00:00.000Z",
  status: "pending_publish",
  artifactUrl: "",
  newDir: "C:/item/new",
  telegramMessageId: 1,
  telegramChatId: 1,
});

test("new records publish each platform from its own artifact directory", () => {
  const itemWithArtifacts = collectorItemSchema.parse({
    ...legacyItem,
    platformArtifacts: {
      toutiao: {
        dir: "C:/item/platforms/toutiao",
        generationStatus: "generated",
        publishStatus: "not_started",
      },
    },
  });

  assert.equal(resolvePublishDir(itemWithArtifacts, "toutiao"), "C:/item/platforms/toutiao");
  assert.equal(resolvePublishDir(legacyItem, "wechat"), "C:/item/new");
});

test("new records never fall back to legacy newDir for a missing platform artifact", () => {
  const partialItem = collectorItemSchema.parse({
    ...legacyItem,
    platformArtifacts: {
      toutiao: { dir: "C:/item/platforms/toutiao", generationStatus: "generated", publishStatus: "not_started" },
    },
  });
  assert.throws(() => resolvePublishDir(partialItem, "wechat"), /发布产物缺失：wechat/);
});

test("an unavailable X adapter does not prevent the final WeChat attempt", async () => {
  const item = collectorItemSchema.parse({
    ...legacyItem,
    platformArtifacts: {
      x: {
        dir: "C:/item/platforms/x",
        generationStatus: "generated",
        publishStatus: "not_started",
      },
      wechat: {
        dir: "C:/item/platforms/wechat",
        generationStatus: "generated",
        publishStatus: "not_started",
      },
    },
  });
  const calls: string[] = [];

  const result = await publishPlatformArtifacts(item, ["x", "wechat"], async (_dir, platform) => {
    calls.push(platform);
    if (platform === "x") throw new Error("录入脚本尚未接入：x");
    return {
      success: true,
      platform: "wechat",
      postUrl: "https://mp.weixin.qq.com/s/example",
      publishStatus: "confirmed",
    };
  });

  assert.deepEqual(calls, ["x", "wechat"]);
  assert.equal(result.results[0].publishStatus, "confirmed");
  assert.equal(result.failures[0].platform, "x");
});

test("retains an external success when its local checkpoint fails", async () => {
  const wechatItem = collectorItemSchema.parse({
    ...legacyItem,
    platformArtifacts: {
      wechat: { dir: "C:/item/platforms/wechat", generationStatus: "generated", publishStatus: "not_started" },
    },
  });
  const result = await publishPlatformArtifacts(
    wechatItem,
    ["wechat"],
    async () => ({ success: true, platform: "wechat", postUrl: "https://mp.weixin.qq.com/s/success", publishStatus: "confirmed" }),
    async () => { throw new Error("Redis checkpoint unavailable"); },
  );
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].publishStatus, "confirmed");
  assert.match(result.failures[0].message, /本地成功检查点写入失败.*Redis checkpoint unavailable/);
});

test("writes each publish manifest inside the target platform directory", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-platform-publish-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const publishDir = path.join(root, "platforms", "toutiao");
  const contentFactoryDir = path.join(root, "content-factory");
  await fs.mkdir(path.join(contentFactoryDir, "Ltool"), { recursive: true });
  await fs.mkdir(path.join(contentFactoryDir, ".playwright"), { recursive: true });
  await fs.mkdir(publishDir, { recursive: true });
  await fs.writeFile(path.join(publishDir, "article.md"), "# 独立平台文章标题\n\n正文", "utf8");
  await fs.writeFile(path.join(publishDir, "cover.png"), "image", "utf8");
  await fs.writeFile(path.join(contentFactoryDir, "Ltool", "platform-specs.json"), JSON.stringify({
    schemaVersion: 1,
    verifiedAt: "2026-07-11T00:00:00.000Z",
    platforms: {
      toutiao: {
        displayName: "头条号",
        title: { minChars: 1, maxChars: 30, recommendedMaxChars: 25, measurement: "Unicode", confidence: "official", source: "test" },
        requiredAssets: ["markdown", "cover"], authDomains: [".toutiao.com"], flow: [], successEvidence: "url",
      },
    },
  }), "utf8");
  await fs.writeFile(path.join(contentFactoryDir, ".playwright", "ltool-edge-state.json"), JSON.stringify({
    cookies: [{ domain: ".toutiao.com", expires: -1 }],
  }), "utf8");
  const item = collectorItemSchema.parse({
    ...legacyItem,
    newDir: "",
    platformTitles: { toutiao: "独立平台文章标题" },
    platformArtifacts: { toutiao: { dir: publishDir, generationStatus: "generated", publishStatus: "not_started" } },
  });

  const result = await writePlatformPublishManifest(item, ["toutiao"], contentFactoryDir);
  assert.equal(result.manifestPaths.toutiao, path.join(publishDir, "publish-manifest.json"));
  assert.equal(JSON.parse(await fs.readFile(result.manifestPaths.toutiao, "utf8")).platforms.toutiao.title, "独立平台文章标题");
});
