import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { hasPublishReadyPlatformArtifacts } from "./publication";
import { collectorItemSchema } from "./types";

async function writeAssets(dir: string) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "article.md"), "# article\n", "utf8");
  await fs.writeFile(path.join(dir, "cover.png"), "image");
}

function itemWith(wechat: string, toutiao: string) {
  return collectorItemSchema.parse({
    id: "item-1",
    number: 1,
    url: "https://example.com/article",
    source: "third_party",
    collectedAt: new Date(0).toISOString(),
    status: "completed",
    artifactUrl: "",
    platformArtifacts: {
      wechat: { dir: wechat, generationStatus: "generated" },
      toutiao: { dir: toutiao, generationStatus: "generated" },
    },
    telegramMessageId: 0,
    telegramChatId: 0,
  });
}

test("requires each enabled platform to have its own article and cover", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-platform-assets-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const wechat = path.join(root, "wechat");
  const toutiao = path.join(root, "toutiao");
  await writeAssets(wechat);
  await fs.mkdir(toutiao);

  assert.equal(
    await hasPublishReadyPlatformArtifacts(itemWith(wechat, toutiao), ["wechat", "toutiao"]),
    false,
  );

  await writeAssets(toutiao);
  assert.equal(
    await hasPublishReadyPlatformArtifacts(itemWith(wechat, toutiao), ["wechat", "toutiao"]),
    true,
  );
});
