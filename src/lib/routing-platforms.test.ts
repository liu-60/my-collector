import assert from "node:assert/strict";
import test from "node:test";
import { resolveRoutingPublishPlatforms } from "./routing-platforms";

test("uses the union of configured bot platforms for shared login preparation", () => {
  assert.deepEqual(resolveRoutingPublishPlatforms({
    schemaVersion: 1,
    bots: [
      { key: "emotional-companion", personaId: "emotional-companion", platforms: ["toutiao"] },
      { key: "side-hustle", personaId: "side-hustle", platforms: ["baijiahao", "wechat"] },
    ],
  }), ["toutiao", "baijiahao", "wechat"]);
});
