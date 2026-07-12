import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizePublishPlatformsForTest,
  orderPublishPlatforms,
  supportedPublishPlatforms,
} from "./app-config";

test("accepts all supported platforms and still puts WeChat last", () => {
  assert.deepEqual(orderPublishPlatforms(["wechat", "x", "xiaohongshu"]), ["x", "xiaohongshu", "wechat"]);
  assert.deepEqual(supportedPublishPlatforms.map((platform) => platform.value), [
    "toutiao",
    "baijiahao",
    "xiaohongshu",
    "bilibili",
    "x",
    "wechat",
  ]);
});

test("filters unknown configured platforms", () => {
  assert.deepEqual(
    normalizePublishPlatformsForTest({ publishPlatforms: ["x", "unknown"] }).publishPlatforms,
    ["x"],
  );
});
