import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { MIN_COLLECTED_IMAGE_BYTES } from "./cover-image";
import type { GeneratedArticle } from "./llm";
import type { PlatformId } from "./platforms";

const LONG_FORM_IMAGE_PLATFORMS = new Set<PlatformId>([
  "wechat",
  "toutiao",
  "baijiahao",
  "bilibili",
]);
const MAX_INLINE_IMAGES = 4;

export async function interleaveCollectedImages(input: {
  platform: PlatformId;
  generated: GeneratedArticle;
  outputDir: string;
  oldDir: string;
  sourceImagePaths: string[];
}) {
  if (
    input.generated.contentFormat === "plain_text"
    || !LONG_FORM_IMAGE_PLATFORMS.has(input.platform)
  ) {
    return input.generated;
  }

  const managedDir = path.join(input.outputDir, "article-images");
  await fs.rm(managedDir, { recursive: true, force: true });
  const baseMarkdown = stripManagedImages(input.generated.markdown);
  const accepted = await acceptedOldImages(input.sourceImagePaths, input.oldDir);
  if (accepted.length === 0) {
    if (baseMarkdown !== input.generated.markdown.trim()) {
      await fs.writeFile(input.generated.markdownPath, `${baseMarkdown}\n`, "utf8");
      return { ...input.generated, markdown: baseMarkdown };
    }
    return input.generated;
  }
  await fs.mkdir(managedDir, { recursive: true });

  const relativePaths: string[] = [];
  for (const [index, image] of accepted.slice(0, MAX_INLINE_IMAGES).entries()) {
    const targetName = `${String(index + 1).padStart(2, "0")}${image.extension}`;
    await fs.copyFile(image.path, path.join(managedDir, targetName));
    relativePaths.push(`article-images/${targetName}`);
  }

  const markdown = interleaveMarkdownImages(baseMarkdown, relativePaths);
  await fs.writeFile(input.generated.markdownPath, `${markdown.trim()}\n`, "utf8");
  return { ...input.generated, markdown };
}

export function interleaveMarkdownImages(markdown: string, imagePaths: string[]) {
  const blocks = markdown.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  let insideFence = false;
  const eligibleIndexes: number[] = [];
  blocks.forEach((block, index) => {
    const startsInsideFence = insideFence;
    const fenceMarkers = block.match(/^\s*(?:`{3,}|~{3,})/gm) || [];
    if (fenceMarkers.length % 2 === 1) insideFence = !insideFence;
    const structural = /^(?:#{1,6}\s|!\[|\s*(?:[-*+]\s|\d+\.\s|>|<|\|))/.test(block);
    if (!startsInsideFence && fenceMarkers.length === 0 && !structural) eligibleIndexes.push(index);
  });
  const count = Math.min(imagePaths.length, eligibleIndexes.length, MAX_INLINE_IMAGES);
  if (count === 0) return markdown.trim();

  const imagesAfter = new Map<number, string[]>();
  for (let index = 0; index < count; index += 1) {
    const eligiblePosition = Math.min(
      eligibleIndexes.length - 1,
      Math.floor(((index + 1) * eligibleIndexes.length) / (count + 1)),
    );
    const blockIndex = eligibleIndexes[eligiblePosition];
    const current = imagesAfter.get(blockIndex) || [];
    current.push(`![采集配图 ${index + 1}](${imagePaths[index]})`);
    imagesAfter.set(blockIndex, current);
  }

  return blocks.flatMap((block, index) => [block, ...(imagesAfter.get(index) || [])]).join("\n\n");
}

async function acceptedOldImages(imagePaths: string[], oldDir: string) {
  const accepted: Array<{ path: string; extension: string }> = [];
  for (const candidate of imagePaths) {
    const imagePath = path.resolve(candidate);
    if (!isPathInside(oldDir, imagePath)) continue;
    const stat = await fs.stat(imagePath).catch(() => null);
    if (!stat?.isFile() || stat.size < MIN_COLLECTED_IMAGE_BYTES) continue;
    const metadata = await sharp(imagePath, { failOn: "warning" }).metadata().catch(() => null);
    const extension = imageExtension(metadata?.format);
    if (extension) accepted.push({ path: imagePath, extension });
  }
  return accepted;
}

function stripManagedImages(markdown: string) {
  return markdown
    .replace(/^!\[采集配图 \d+\]\(article-images\/[^)]+\)\s*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function imageExtension(format: string | undefined) {
  if (format === "jpeg") return ".jpg";
  if (format === "png") return ".png";
  if (format === "webp") return ".webp";
  if (format === "gif") return ".gif";
  return "";
}

function isPathInside(parent: string, candidate: string) {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return Boolean(relative) && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}
