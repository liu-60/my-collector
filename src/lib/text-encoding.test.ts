import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { normalizeLegacyMojibake } from "./text-encoding";

test("repairs UTF-8 text that was persisted as Latin-1 mojibake", () => {
  const mojibake = String.fromCharCode(0xe5, 0xae, 0x9e, 0xe6, 0x88, 0x98);

  assert.equal(normalizeLegacyMojibake(mojibake), "\u5b9e\u6218");
});

test("leaves correctly encoded Chinese text unchanged", () => {
  assert.equal(normalizeLegacyMojibake("\u4f4e\u98ce\u9669\u526f\u4e1a\u7b56\u7565\u5e08"), "\u4f4e\u98ce\u9669\u526f\u4e1a\u7b56\u7565\u5e08");
});

test("repairs double-encoded legacy mojibake without changing the intended text", () => {
  const once = Buffer.from("\u5b9e\u6218", "utf8").toString("latin1");
  const twice = Buffer.from(once, "utf8").toString("latin1");

  assert.equal(normalizeLegacyMojibake(twice), "\u5b9e\u6218");
});

test("preserves text when a legacy encoding error is irreversible", () => {
  const original = String.fromCharCode(0xe6, 0xb8, 0xa9, 0xef, 0xbf, 0xbd, 0xc2, 0x85);

  assert.equal(normalizeLegacyMojibake(original), original);
});
