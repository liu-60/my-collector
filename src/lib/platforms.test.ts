import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { mainDocRoot, platformDir } from "./paths";
import { isPlatformAdapterAvailable, orderPublishPlatforms } from "./platforms";

test("orders WeChat last and marks future adapters unavailable", () => {
  assert.deepEqual(orderPublishPlatforms(["wechat", "x", "wechat", "bilibili"]), ["x", "bilibili", "wechat"]);
  assert.equal(isPlatformAdapterAvailable("xiaohongshu"), false);
});

test("creates an isolated platform artifact directory", () => {
  assert.equal(platformDir(42, "x"), path.join(mainDocRoot, "42", "platforms", "x"));
});
