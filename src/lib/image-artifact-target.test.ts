import assert from "node:assert/strict";
import test from "node:test";
import { applyImageArtifactPath, resolveImageArtifactTarget } from "./image-artifact-target";
import { collectorItemSchema } from "./types";

const baseItem = collectorItemSchema.parse({
  id: "item-1",
  number: 1,
  url: "https://example.com/article",
  source: "third_party",
  collectedAt: new Date().toISOString(),
  status: "completed",
  artifactUrl: "C:/items/1",
  telegramMessageId: 1,
  telegramChatId: 1,
});

test("platform items require an explicit image target and never fall back to legacy newDir", () => {
  const item = collectorItemSchema.parse({
    ...baseItem,
    newDir: "C:/items/1/new",
    platformArtifacts: {
      wechat: { dir: "C:/items/1/platforms/wechat", imagePrompt: "wechat cover" },
    },
  });

  assert.throws(() => resolveImageArtifactTarget(item, null), /platform is required/);
  const target = resolveImageArtifactTarget(item, "wechat");
  assert.deepEqual(target, {
    kind: "platform",
    platform: "wechat",
    dir: "C:/items/1/platforms/wechat",
    imagePrompt: "wechat cover",
  });

  const updated = applyImageArtifactPath(item, target, "C:/items/1/platforms/wechat/cover.png");
  assert.equal(updated.newDir, "C:/items/1/new");
  assert.equal(updated.generatedImagePath, "");
  assert.equal(updated.platformArtifacts.wechat?.coverImagePath, "C:/items/1/platforms/wechat/cover.png");
});

test("legacy items retain the historical image directory contract", () => {
  assert.deepEqual(resolveImageArtifactTarget(baseItem, null), {
    kind: "legacy",
    dir: "",
    imagePrompt: "",
  });
});

test("platform items reject an empty artifact directory instead of using legacy newDir", () => {
  const item = collectorItemSchema.parse({
    ...baseItem,
    newDir: "C:/items/1/new",
    platformArtifacts: { wechat: { dir: "", imagePrompt: "wechat cover" } },
  });

  assert.throws(() => resolveImageArtifactTarget(item, "wechat"), /directory is missing/);
});
