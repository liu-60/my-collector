import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import sharp from "sharp";
import TurndownService from "turndown";
import { MIN_COLLECTED_IMAGE_BYTES } from "./cover-image";
import { safeFileName } from "./paths";
import { systemDownloadFile, systemGetText } from "./system-http";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
});

export type CapturedContent = {
  title: string;
  markdown: string;
  markdownPath: string;
  imagePaths: string[];
};

export async function captureUrlToOld(url: string, oldDir: string): Promise<CapturedContent> {
  await fs.mkdir(oldDir, { recursive: true });

  const html = url.startsWith("file://") ? await fs.readFile(fileURLToPath(url), "utf8") : await systemGetText(url);
  const dom = new JSDOM(html, { url });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();

  if (!article?.textContent?.trim()) {
    throw new Error("正文采集失败：页面没有可提取的正文内容。");
  }

  const title = article.title?.trim() || new URL(url).hostname;
  const contentHtml = article.content || dom.window.document.body.innerHTML;
  const markdown = `# ${title}\n\n来源：${url}\n\n${turndown.turndown(contentHtml).trim()}\n`;
  const markdownPath = path.join(oldDir, `${safeFileName(title)}.md`);
  await fs.writeFile(markdownPath, markdown, "utf8");

  const imagePaths = await downloadArticleImages(new JSDOM(contentHtml), url, oldDir);

  return {
    title,
    markdown,
    markdownPath,
    imagePaths,
  };
}

export async function filterCapturedImages(
  imagePaths: string[],
  minBytes = MIN_COLLECTED_IMAGE_BYTES,
) {
  const accepted: string[] = [];

  for (const imagePath of imagePaths) {
    const stat = await fs.stat(imagePath).catch(() => null);
    const decodable = stat && stat.size >= minBytes
      ? await sharp(imagePath, { failOn: "warning" }).stats().then(() => true).catch(() => false)
      : false;

    if (decodable) {
      accepted.push(imagePath);
    } else {
      await fs.rm(imagePath, { force: true });
    }
  }

  return accepted;
}

export async function downloadArticleImages(
  dom: JSDOM,
  pageUrl: string,
  oldDirPath: string,
  download: (url: string, outputPath: string) => Promise<void> = systemDownloadFile,
) {
  const imageDir = path.join(oldDirPath, "images");
  await fs.rm(imageDir, { recursive: true, force: true });
  const urls = Array.from(new Set(Array.from(dom.window.document.querySelectorAll("img"))
    .map(selectImageSource)
    .filter(Boolean)
    .map((src) => new URL(src, pageUrl).toString())
    .filter((src) => src.startsWith("http"))));

  if (urls.length === 0) {
    return [];
  }

  await fs.mkdir(imageDir, { recursive: true });
  const imagePaths: string[] = [];

  for (const imageUrl of urls) {
    if (imagePaths.length >= 5) break;
    const extension = imageExtension(imageUrl);
    const outputPath = path.join(imageDir, `${String(imagePaths.length + 1).padStart(2, "0")}${extension}`);
    try {
      await download(imageUrl, outputPath);
      const accepted = await filterCapturedImages([outputPath]);
      if (accepted.length > 0) imagePaths.push(outputPath);
    } catch {
      await fs.rm(outputPath, { force: true });
    }
  }

  return imagePaths;
}

function selectImageSource(image: Element) {
  const srcset = image.getAttribute("data-srcset") || image.getAttribute("srcset") || "";
  return image.getAttribute("data-src")
    || image.getAttribute("data-original")
    || image.getAttribute("data-lazy-src")
    || largestSrcsetCandidate(srcset)
    || image.getAttribute("src")
    || "";
}

function largestSrcsetCandidate(srcset: string) {
  return srcset.split(",")
    .map((candidate) => {
      const [url, descriptor = "1x"] = candidate.trim().split(/\s+/);
      const score = descriptor.endsWith("w") ? Number.parseFloat(descriptor) : Number.parseFloat(descriptor) * 1000;
      return { url, score: Number.isFinite(score) ? score : 0 };
    })
    .filter(({ url }) => Boolean(url))
    .sort((left, right) => right.score - left.score)[0]?.url || "";
}

export async function pruneOldImages(rootDir: string) {
  const imageFiles: string[] = [];
  await walk(rootDir, async (directory, entries) => {
    if (path.basename(directory).toLowerCase() !== "images" || path.basename(path.dirname(directory)).toLowerCase() !== "old") return;
    imageFiles.push(...entries.filter((entry) => entry.isFile()).map((entry) => path.join(directory, entry.name)));
  });
  const accepted = await filterCapturedImages(imageFiles);
  return { scanned: imageFiles.length, retained: accepted.length, removed: imageFiles.length - accepted.length };
}

async function walk(
  directory: string,
  visit: (directory: string, entries: import("node:fs").Dirent[]) => Promise<void>,
) {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  await visit(directory, entries);
  for (const entry of entries) {
    if (entry.isDirectory()) await walk(path.join(directory, entry.name), visit);
  }
}

function imageExtension(url: string) {
  const pathname = new URL(url).pathname.toLowerCase();

  if (pathname.endsWith(".png")) return ".png";
  if (pathname.endsWith(".webp")) return ".webp";
  if (pathname.endsWith(".gif")) return ".gif";
  return ".jpg";
}
