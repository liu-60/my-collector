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

test("global platform changes do not alter a queued item routing snapshot", () => {
  const routed = collectorItemSchema.parse({
    ...item,
    targetPublishPlatforms: ["wechat", "xiaohongshu", "x"],
  });

  assert.deepEqual(
    resolveItemPublishPlatforms(routed, ["toutiao"]),
    ["xiaohongshu", "x", "wechat"],
  );
});

test("legacy queued items prefer generated artifact platforms before global fallback", () => {
  assert.deepEqual(resolveItemPublishPlatforms(item, ["toutiao"]), ["wechat"]);
  const withoutArtifacts = collectorItemSchema.parse({ ...item, platformArtifacts: {} });
  assert.deepEqual(resolveItemPublishPlatforms(withoutArtifacts, ["toutiao"]), ["toutiao"]);
});
