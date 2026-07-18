import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
import sharp from "sharp";
import test from "node:test";
import { downloadArticleImages, filterCapturedImages, pruneOldImages } from "./content";

const MIN_CAPTURED_IMAGE_BYTES = 20 * 1024;

test("old image admission removes files below 20 KiB and invalid images", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-old-images-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const smallPath = path.join(root, "small.png");
  const boundaryPath = path.join(root, "boundary.png");
  const invalidPath = path.join(root, "invalid.jpg");
  const largePath = path.join(root, "large.png");

  const small = await sharp({
    create: { width: 16, height: 16, channels: 4, background: "#123456" },
  }).png().toBuffer();
  const boundaryBase = await sharp({
    create: { width: 32, height: 32, channels: 4, background: "#654321" },
  }).png().toBuffer();
  const large = await sharp(Buffer.from(Array.from({ length: 256 * 256 * 3 }, (_, index) => index % 251)), {
    raw: { width: 256, height: 256, channels: 3 },
  }).png({ compressionLevel: 0 }).toBuffer();

  await fs.writeFile(smallPath, small);
  await fs.writeFile(boundaryPath, Buffer.concat([
    boundaryBase,
    Buffer.alloc(MIN_CAPTURED_IMAGE_BYTES - boundaryBase.length),
  ]));
  await fs.writeFile(invalidPath, Buffer.alloc(MIN_CAPTURED_IMAGE_BYTES + 1, "x"));
  await fs.writeFile(largePath, large);

  const accepted = await filterCapturedImages([smallPath, boundaryPath, invalidPath, largePath]);

  assert.deepEqual(accepted, [boundaryPath, largePath]);
  await assert.rejects(fs.access(smallPath));
  await assert.rejects(fs.access(invalidPath));
  await fs.access(boundaryPath);
  await fs.access(largePath);
});

test("article image download prefers lazy sources, deduplicates, and isolates failed or small images", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-download-images-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dom = new JSDOM(`<article>
    <img src="/placeholder.gif" data-src="/real-1.png">
    <img src="/real-1.png">
    <img data-original="/failed.jpg">
    <img src="/small.webp">
  </article>`);
  const large = await sharp(Buffer.from(Array.from({ length: 256 * 256 * 3 }, (_, index) => (index * 19) % 251)), {
    raw: { width: 256, height: 256, channels: 3 },
  }).png({ compressionLevel: 0 }).toBuffer();
  const small = await sharp({
    create: { width: 8, height: 8, channels: 4, background: "#123456" },
  }).webp().toBuffer();
  const requested: string[] = [];

  const accepted = await downloadArticleImages(dom, "https://example.com/article", root, async (url, target) => {
    requested.push(url);
    if (url.endsWith("failed.jpg")) throw new Error("download failed");
    await fs.writeFile(target, url.endsWith("small.webp") ? small : large);
  });

  assert.deepEqual(requested, [
    "https://example.com/real-1.png",
    "https://example.com/failed.jpg",
    "https://example.com/small.webp",
  ]);
  assert.equal(accepted.length, 1);
  assert.equal(path.basename(accepted[0]), "01.png");
  assert.deepEqual(await fs.readdir(path.join(root, "images")), ["01.png"]);
});

test("article image download keeps scanning after small candidates until five valid images are retained", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-download-refill-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dom = new JSDOM(`<article>${Array.from({ length: 8 }, (_, index) => `<img src="/${index + 1}.png">`).join("")}</article>`);
  const large = await sharp(Buffer.from(Array.from({ length: 256 * 256 * 3 }, (_, index) => (index * 23) % 251)), {
    raw: { width: 256, height: 256, channels: 3 },
  }).png({ compressionLevel: 0 }).toBuffer();
  const small = await sharp({
    create: { width: 8, height: 8, channels: 4, background: "#123456" },
  }).png().toBuffer();
  const requested: string[] = [];

  const accepted = await downloadArticleImages(dom, "https://example.com/article", root, async (url, target) => {
    requested.push(url);
    await fs.writeFile(target, /\/(?:1|2|3)\.png$/.test(url) ? small : large);
  });

  assert.equal(accepted.length, 5);
  assert.equal(requested.length, 8);
  assert.deepEqual(await fs.readdir(path.join(root, "images")), ["01.png", "02.png", "03.png", "04.png", "05.png"]);
});

test("article image directory is managed and stale files disappear when a recapture has no images", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-download-managed-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const imageDir = path.join(root, "images");
  await fs.mkdir(imageDir, { recursive: true });
  await fs.writeFile(path.join(imageDir, "stale.jpg"), Buffer.alloc(MIN_CAPTURED_IMAGE_BYTES + 1));

  const accepted = await downloadArticleImages(new JSDOM("<article>No image</article>"), "https://example.com/article", root);

  assert.deepEqual(accepted, []);
  await assert.rejects(fs.access(imageDir));
});

test("srcset selection downloads the largest candidate", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-download-srcset-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dom = new JSDOM('<img srcset="/small.jpg 320w, /large.jpg 1600w">');
  const large = await sharp(Buffer.from(Array.from({ length: 256 * 256 * 3 }, (_, index) => (index * 29) % 251)), {
    raw: { width: 256, height: 256, channels: 3 },
  }).jpeg({ quality: 100 }).toBuffer();
  const requested: string[] = [];
  await downloadArticleImages(dom, "https://example.com/article", root, async (url, target) => {
    requested.push(url);
    await fs.writeFile(target, large);
  });
  assert.deepEqual(requested, ["https://example.com/large.jpg"]);
});

test("old image maintenance removes historical small files across item directories", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-prune-old-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const imageDir = path.join(root, "42", "old", "images");
  await fs.mkdir(imageDir, { recursive: true });
  const small = path.join(imageDir, "small.png");
  const large = path.join(imageDir, "large.png");
  await fs.writeFile(small, Buffer.alloc(100));
  await sharp(Buffer.from(Array.from({ length: 256 * 256 * 3 }, (_, index) => (index * 31) % 251)), {
    raw: { width: 256, height: 256, channels: 3 },
  }).png({ compressionLevel: 0 }).toFile(large);

  assert.deepEqual(await pruneOldImages(root), { scanned: 2, retained: 1, removed: 1 });
  await assert.rejects(fs.access(small));
  await fs.access(large);
});
