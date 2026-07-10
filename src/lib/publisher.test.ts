import assert from "node:assert/strict";
import test from "node:test";
import { parsePublishLifecycleEvent } from "./publisher";

test("parses a valid WeChat QR lifecycle event", () => {
  const event = parsePublishLifecycleEvent(`COLLECTOR_PUBLISH_EVENT ${JSON.stringify({
    type: "wechat-qr-ready",
    platform: "wechat",
    qrScreenshot: "C:/tmp/qr.png",
    validForMinutes: 30,
    expiresAt: "2026-07-10T12:00:00.000Z",
  })}`);
  assert.equal(event?.type, "wechat-qr-ready");
  assert.equal(event?.validForMinutes, 30);
});

test("ignores malformed or unrelated lifecycle output", () => {
  assert.equal(parsePublishLifecycleEvent("COLLECTOR_PUBLISH_EVENT not-json"), null);
  assert.equal(parsePublishLifecycleEvent('COLLECTOR_PUBLISH_EVENT {"type":"other"}'), null);
  assert.equal(parsePublishLifecycleEvent("ordinary workflow output"), null);
});
