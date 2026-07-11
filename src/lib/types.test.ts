import assert from "node:assert/strict";
import test from "node:test";
import { collectorItemSchema } from "./types";

const legacyItem = {
  id: "legacy-item",
  number: 42,
  url: "https://example.com/legacy",
  source: "third_party",
  collectedAt: "2026-07-11T00:00:00.000Z",
  status: "completed",
  artifactUrl: "",
  newDir: "C:/legacy/new",
  telegramMessageId: 1,
  telegramChatId: 1,
};

test("legacy item defaults platform artifacts without changing newDir", () => {
  const item = collectorItemSchema.parse(legacyItem);
  assert.deepEqual(item.platformArtifacts, {});
  assert.equal(item.newDir, "C:/legacy/new");
});

test("defaults optional fields for a known platform artifact", () => {
  const item = collectorItemSchema.parse({
    ...legacyItem,
    platformArtifacts: { x: { dir: "C:/legacy/platforms/x" } },
  });

  assert.deepEqual(item.platformArtifacts.x, {
    dir: "C:/legacy/platforms/x",
    markdownPath: "",
    imagePrompt: "",
    coverImagePath: "",
    title: "",
    generationStatus: "pending",
    publishStatus: "not_started",
    errorMessage: "",
  });
});

test("rejects an artifact whose platform key is unknown", () => {
  assert.throws(() => collectorItemSchema.parse({
    ...legacyItem,
    platformArtifacts: {
      unknown: {
        dir: "C:/unknown",
        generationStatus: "pending",
        publishStatus: "not_started",
      },
    },
  }));
});
