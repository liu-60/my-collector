import assert from "node:assert/strict";
import test from "node:test";
import { formatPublishFailureNotification, normalizeFailure } from "./publish-failure-knowledge";

test("publish failure fingerprints ignore volatile URLs, paths and large ids", () => {
  const first = normalizeFailure("locator timeout at C:\\temp\\123\\page.html https://example.com/a 123456");
  const second = normalizeFailure("locator timeout at C:\\other\\456\\page.html https://example.com/b 999999");
  assert.equal(first, second);
});

test("failure normalization removes legacy retry-history wrappers", () => {
  const single = normalizeFailure("selector timeout");
  const retried = normalizeFailure(
    "selector timeout\nPublish attempts: attempt 1: selector timeout | attempt 2: selector timeout | attempt 3: selector timeout\nRetry decision: transient",
  );
  assert.equal(single, retried);
});

test("final failure notification states that the platform ran once without automatic republish", () => {
  const message = formatPublishFailureNotification(33, [{
    platform: "toutiao",
    attemptCount: 1,
    fingerprint: "abc123",
    resolutionHint: "重新录制最终确认动作。",
    lastDetails: "Failure evidence screenshot=C:\\failures\\toutiao-1.png html=C:\\failures\\toutiao-1.html",
  }]);

  assert.match(message, /#33 自动发布失败/);
  assert.match(message, /仅执行 1 次，失败后未自动补发/);
  assert.match(message, /toutiao.*abc123/);
  assert.match(message, /重新录制最终确认动作/);
  assert.match(message, /toutiao-1\.png/);
});
