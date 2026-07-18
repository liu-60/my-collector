import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);
export const MIN_COLLECTED_IMAGE_BYTES = 20 * 1024;

export async function findImagesRecursively(rootDir: string) {
  const results: string[] = [];
  await walk(rootDir, results);
  return results;
}

export async function copyLargestImageToCover(imagePaths: string[], outputDir: string) {
  if (!imagePaths.length) {
    throw new Error("无图片可用：old 目录没有可用图片。");
  }

  const candidates = (await Promise.all(imagePaths.map(async (imagePath) => {
    const stat = await fs.stat(imagePath).catch(() => null);
    if (!stat?.isFile() || stat.size < MIN_COLLECTED_IMAGE_BYTES) return null;
    const metadata = await sharp(imagePath, { failOn: "warning" }).metadata().catch(() => null);
    const extension = imageExtension(metadata?.format);
    const decoded = extension
      ? await sharp(imagePath, { failOn: "warning" }).stats().then(() => true).catch(() => false)
      : false;
    return decoded && metadata?.width && metadata.height
      ? { imagePath, size: stat.size, extension }
      : null;
  }))).filter((item): item is { imagePath: string; size: number; extension: string } => Boolean(item));

  if (!candidates.length) {
    throw new Error("无图片可用：old 目录图片文件不可读取。");
  }

  await fs.mkdir(outputDir, { recursive: true });
  const largest = candidates.sort((left, right) => right.size - left.size)[0];
  const outputPath = path.join(outputDir, `collected-cover${largest.extension}`);
  await fs.copyFile(largest.imagePath, outputPath);
  return outputPath;
}

function imageExtension(format: string | undefined) {
  if (format === "jpeg") return ".jpg";
  if (format === "png") return ".png";
  if (format === "webp") return ".webp";
  if (format === "gif") return ".gif";
  return "";
}

export async function clearManagedCoverFiles(outputDir: string) {
  const entries = await fs.readdir(outputDir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  await Promise.all(entries
    .filter((entry) => entry.isFile() && /^(?:generated|collected|self-test)-cover\.(?:png|jpe?g|webp|gif)$/i.test(entry.name))
    .map((entry) => fs.rm(path.join(outputDir, entry.name), { force: true })));
}

async function walk(dir: string, results: string[]) {
  const entries = await fs.readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(fullPath, results);
      continue;
    }

    if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      results.push(fullPath);
    }
  }
}
