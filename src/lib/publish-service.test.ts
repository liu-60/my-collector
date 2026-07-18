import assert from "node:assert/strict";
import test from "node:test";
import { resolveItemPublishPlatforms, withPlatformPublishStatus } from "./publish-service";
import { collectorItemSchema } from "./types";

const item = collectorItemSchema.parse({
  id: "publish-status-item",
  number: 1,
  url: "https://example.com/article",
  source: "third_party",
  collectedAt: "2026-07-11T00:00:00.000Z",
  status: "publishing",
  artifactUrl: "",
  platformArtifacts: {
    wechat: { dir: "C:/item/platforms/wechat", generationStatus: "generated", publishStatus: "not_started" },
  },
  telegramMessageId: 1,
  telegramChatId: 1,
});

test("tracks WeChat QR readiness without treating it as confirmed", () => {
  const qrReady = withPlatformPublishStatus(item, "wechat", "qr-ready");
  assert.equal(qrReady.platformArtifacts.wechat?.publishStatus, "qr-ready");
  assert.equal(qrReady.status, "publishing");

  const confirmed = withPlatformPublishStatus(qrReady, "wechat", "confirmed");
  assert.equal(confirmed.platformArtifacts.wechat?.publishStatus, "confirmed");
});

test("records a platform publish failure without discarding its generated paths", () => {
  const failed = withPlatformPublishStatus(item, "wechat", "failed", "confirmation timeout");
  assert.equal(failed.platformArtifacts.wechat?.dir, "C:/item/platforms/wechat");
  assert.equal(failed.platformArtifacts.wechat?.errorMessage, "confirmation timeout");
});

test("a queued bot routing snapshot remains the execution plan even when the source or global default differs", () => {
  const routed = collectorItemSchema.parse({
    ...item,
    targetPublishPlatforms: ["wechat", "toutiao", "xiaohongshu"],
  });

  assert.deepEqual(
    resolveItemPublishPlatforms(routed, ["toutiao"]),
    ["toutiao", "xiaohongshu", "wechat"],
  );
});

test("a WeChat source article can be published to the Toutiao-only emotional companion route", () => {
  const routed = collectorItemSchema.parse({
    ...item,
    source: "wechat",
    targetPublishPlatforms: ["toutiao"],
    personaId: "emotional-companion",
  });

  assert.deepEqual(resolveItemPublishPlatforms(routed, ["wechat"]), ["toutiao"]);
});

test("legacy queued items only reuse generated artifacts enabled by the current configuration", () => {
  assert.deepEqual(resolveItemPublishPlatforms(item, ["toutiao"]), ["toutiao"]);
  const withoutArtifacts = collectorItemSchema.parse({ ...item, platformArtifacts: {} });
  assert.deepEqual(resolveItemPublishPlatforms(withoutArtifacts, ["toutiao"]), ["toutiao"]);
});

test("legacy queued items retain only enabled artifact platforms when stale platform folders exist", () => {
  const legacy = collectorItemSchema.parse({
    ...item,
    platformArtifacts: {
      wechat: { dir: "C:/item/platforms/wechat", generationStatus: "generated", publishStatus: "not_started" },
      toutiao: { dir: "C:/item/platforms/toutiao", generationStatus: "generated", publishStatus: "not_started" },
    },
  });

  assert.deepEqual(resolveItemPublishPlatforms(legacy, ["toutiao"]), ["toutiao"]);
});
