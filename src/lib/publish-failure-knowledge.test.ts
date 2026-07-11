import assert from "node:assert/strict";
import test from "node:test";
import { formatPublishFailureNotification, normalizeFailure } from "./publish-failure-knowledge";

test("publish failure fingerprints ignore volatile URLs, paths and large ids", () => {
  const first = normalizeFailure("locator timeout at C:\\temp\\123\\page.html https://example.com/a 123456");
  const second = normalizeFailure("locator timeout at C:\\other\\456\\page.html https://example.com/b 999999");
  assert.equal(first, second);
});

test("failure normalization removes retry-history wrappers", () => {
  const single = normalizeFailure("selector timeout");
  const retried = normalizeFailure(
    "selector timeout\nPublish attempts: attempt 1: selector timeout | attempt 2: selector timeout | attempt 3: selector timeout\nRetry decision: transient",
  );
  assert.equal(single, retried);
});

test("final failure notification includes attempts, fingerprint and repair hint", () => {
  const message = formatPublishFailureNotification(33, [{
    platform: "toutiao",
    attemptCount: 3,
    fingerprint: "abc123",
    resolutionHint: "重新录制最终确认动作。",
    lastDetails: "Failure evidence screenshot=C:\\failures\\toutiao-1.png html=C:\\failures\\toutiao-1.html",
  }]);

  assert.match(message, /#33 自动发布失败/);
  assert.match(message, /首次执行和 2 次补偿均未成功/);
  assert.match(message, /toutiao.*abc123/);
  assert.match(message, /重新录制最终确认动作/);
  assert.match(message, /toutiao-1\.png/);
});
