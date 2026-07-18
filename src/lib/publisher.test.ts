import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyPublishRetry,
  executePublishAttempts,
  executePublishOnce,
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
    postUrl: "https://mp.weixin.qq.com/s/confirmed",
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

test("parses irreversible submit markers", () => {
  const event = parsePublishLifecycleEvent('COLLECTOR_PUBLISH_EVENT {"type":"platform-submit-started","platform":"toutiao"}');
  assert.equal(event?.type, "platform-submit-started");
});

test("legacy publish helper exports remain single-attempt and never classify an error as retryable", async () => {
  let attempts = 0;
  await assert.rejects(executePublishAttempts({
    platform: "toutiao",
    maxAttempts: 3,
    retryDelaysMs: [0, 0],
    run: async () => {
      attempts += 1;
      throw new Error("selector timeout");
    },
  }), /selector timeout/);
  assert.equal(attempts, 1);
  assert.equal(classifyPublishRetry({ message: "selector timeout" }).retryable, false);
});

test("a platform failure runs the publish automation exactly once", async () => {
  let attempts = 0;
  const events: Array<{ platform: string; attempt: number; maxAttempts: number; status: string }> = [];
  await assert.rejects(executePublishOnce({
    platform: "toutiao",
    onAttempt: async (event) => {
      events.push(event);
    },
    run: async () => {
      attempts += 1;
      throw new Error("Target page, context or browser has been closed");
    },
  }), /Target page, context or browser has been closed/);
  assert.equal(attempts, 1);
  assert.deepEqual(events, [
    { platform: "toutiao", attempt: 1, maxAttempts: 1, status: "started" },
    { platform: "toutiao", attempt: 1, maxAttempts: 1, status: "failed" },
  ]);
});

test("a failure after an irreversible submit marker still runs exactly once", async () => {
  let attempts = 0;
  await assert.rejects(executePublishOnce({
    platform: "toutiao",
    run: async () => {
      attempts += 1;
      throw Object.assign(new Error("success evidence timed out"), { submissionStarted: true });
    },
  }), /success evidence timed out/);
  assert.equal(attempts, 1);
});

test("attempt-log callback failures do not block publishing", async () => {
  let attempts = 0;
  const result = await executePublishOnce({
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

test("a platform failure retains the single automation evidence without retry wrappers", async () => {
  let attempts = 0;
  await assert.rejects(executePublishOnce({
    platform: "baijiahao",
    run: async () => {
      attempts += 1;
      throw Object.assign(new Error("selector timeout"), { details: `screenshot-attempt-${attempts}.png` });
    },
  }), (error: unknown) => {
    assert.equal((error as Error).message, "selector timeout");
    const details = (error as { details?: string }).details || "";
    assert.equal(details, "screenshot-attempt-1.png");
    return true;
  });
  assert.equal(attempts, 1);
});
