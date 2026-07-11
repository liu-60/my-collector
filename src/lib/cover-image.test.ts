import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import test from "node:test";
import { clearManagedCoverFiles, copyLargestImageToCover } from "./cover-image";

test("largest captured image replaces stale managed covers", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-cover-"));
  const oldDir = path.join(root, "old");
  const outputDir = path.join(root, "new");
  try {
    await fs.mkdir(oldDir);
    await fs.mkdir(outputDir);
    const small = path.join(oldDir, "small.jpg");
    const large = path.join(oldDir, "large.png");
    const invalid = path.join(oldDir, "invalid.jpg");
    const smallImage = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } },
    }).jpeg().toBuffer();
    const largeImage = await sharp({
      create: { width: 128, height: 128, channels: 4, background: { r: 4, g: 5, b: 6, alpha: 1 } },
    }).png().toBuffer();
    await fs.writeFile(small, smallImage);
    await fs.writeFile(large, largeImage);
    await fs.writeFile(invalid, Buffer.alloc(10_000, "<html>error</html>"));
    await fs.writeFile(path.join(outputDir, "generated-cover.png"), Buffer.alloc(5, 3));

    await clearManagedCoverFiles(outputDir);
    const cover = await copyLargestImageToCover([small, invalid, large], outputDir);

    assert.equal(path.basename(cover), "collected-cover.png");
    assert.equal((await fs.stat(cover)).size, largeImage.length);
    await assert.rejects(fs.access(path.join(outputDir, "generated-cover.png")));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("cover extension follows the decoded image format", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-cover-format-"));
  const outputDir = path.join(root, "new");
  try {
    const disguisedPng = path.join(root, "largest.jpg");
    await fs.writeFile(disguisedPng, await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 1 } },
    }).png().toBuffer());

    const cover = await copyLargestImageToCover([disguisedPng], outputDir);

    assert.equal(path.basename(cover), "collected-cover.png");
    assert.equal((await sharp(cover).metadata()).format, "png");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
