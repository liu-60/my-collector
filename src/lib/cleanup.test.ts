import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { restoreCleanupDirectories, stageCleanupDirectories } from "./cleanup";

test("cleanup staging can restore all artifact directories before commit", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-cleanup-"));
  const first = path.join(root, "1");
  const second = path.join(root, "2");
  try {
    await fs.mkdir(first);
    await fs.mkdir(second);
    await fs.writeFile(path.join(first, "article.md"), "first");
    await fs.writeFile(path.join(second, "cover.png"), "second");

    const staged = await stageCleanupDirectories(root, [first, second]);
    await assert.rejects(fs.access(first));
    await assert.rejects(fs.access(second));

    await restoreCleanupDirectories(staged);
    assert.equal(await fs.readFile(path.join(first, "article.md"), "utf8"), "first");
    assert.equal(await fs.readFile(path.join(second, "cover.png"), "utf8"), "second");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
