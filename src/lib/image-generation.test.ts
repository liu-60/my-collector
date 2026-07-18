import assert from "node:assert/strict";
import test from "node:test";
import { buildCoverImagePrompt, resolveCoverImageSpec } from "./image-generation";

test("Toutiao uses a landscape cover specification", () => {
  assert.deepEqual(resolveCoverImageSpec("toutiao"), {
    size: "1536x1024",
    orientation: "landscape",
  });
  assert.match(buildCoverImagePrompt("AI coding workflow", "toutiao"), /横版/);
  assert.match(buildCoverImagePrompt("AI coding workflow", "toutiao"), /3:2/);
});

test("Xiaohongshu keeps its portrait first-image specification", () => {
  assert.deepEqual(resolveCoverImageSpec("xiaohongshu"), {
    size: "1024x1536",
    orientation: "portrait",
  });
});
