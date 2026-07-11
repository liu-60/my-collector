import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyPublishRetry,
  executePublishAttempts,
  parsePublishLifecycleEvent,
  publishWithContentFactoryPlatform,
  validateSuccessfulPublishResult,
} from "./publisher";

test("future platform fails before the external publisher is spawned", async () => {
  await assert.rejects(
    publishWithContentFactoryPlatform("C:/item/platforms/x", "x"),
    /录入脚本尚未接入：x/,
  );
});

test("WeChat QR readiness is not accepted as final publish success", () => {
  assert.throws(() => validateSuccessfulPublishResult({
    success: true,
    platform: "wechat",
    postUrl: "https://mp.weixin.qq.com/cgi-bin/appmsg",
    publishStatus: "qr-ready",
  }, "wechat"), /not confirmed/);

  assert.doesNotThrow(() => validateSuccessfulPublishResult({
    success: true,
    platform: "wechat",
    postUrl: "https://mp.weixin.qq.com\/s\/confirmed",
    publishStatus: "confirmed",
  }, "wechat"));
});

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

test("parses irreversible submit markers and classifies safe retries", () => {
  const event = parsePublishLifecycleEvent('COLLECTOR_PUBLISH_EVENT {"type":"platform-submit-started","platform":"toutiao"}');
  assert.equal(event?.type, "platform-submit-started");
  assert.equal(classifyPublishRetry({ message: "locator.click: Timeout 30000ms" }).retryable, true);
  assert.equal(classifyPublishRetry({ message: "Not logged in" }).retryable, false);
  assert.equal(classifyPublishRetry({ message: "page closed", submissionStarted: true }).retryable, false);
});

test("transient publish failures receive two compensation attempts", async () => {
  let attempts = 0;
  const result = await executePublishAttempts({
    platform: "toutiao",
    retryDelaysMs: [0, 0],
    run: async () => {
      attempts += 1;
      if (attempts < 3) throw new Error("Target page, context or browser has been closed");
      return "published";
    },
  });
  assert.equal(result, "published");
  assert.equal(attempts, 3);
});

test("an irreversible submit marker disables compensation retries", async () => {
  let attempts = 0;
  await assert.rejects(executePublishAttempts({
    platform: "toutiao",
    retryDelaysMs: [0, 0],
    run: async () => {
      attempts += 1;
      throw Object.assign(new Error("success evidence timed out"), { submissionStarted: true });
    },
  }), /禁止自动重试/);
  assert.equal(attempts, 1);
});

test("attempt-log callback failures do not block publishing", async () => {
  let attempts = 0;
  const result = await executePublishAttempts({
    platform: "toutiao",
    onAttempt: async () => {
      throw new Error("task log temporarily unavailable");
    },
    run: async () => {
      attempts += 1;
      return "published";
    },
  });

  assert.equal(result, "published");
  assert.equal(attempts, 1);
});

test("final retry error retains evidence from every attempt", async () => {
  let attempts = 0;
  await assert.rejects(executePublishAttempts({
    platform: "baijiahao",
    retryDelaysMs: [0, 0],
    run: async () => {
      attempts += 1;
      throw Object.assign(new Error("selector timeout"), { details: `screenshot-attempt-${attempts}.png` });
    },
  }), (error: unknown) => {
    const details = (error as { details?: string }).details || "";
    assert.match(details, /attempt 1.*screenshot-attempt-1\.png/s);
    assert.match(details, /attempt 2.*screenshot-attempt-2\.png/s);
    assert.match(details, /attempt 3.*screenshot-attempt-3\.png/s);
    return true;
  });
});
