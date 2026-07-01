import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import TurndownService from "turndown";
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

  const imagePaths = await downloadArticleImages(dom, url, oldDir);

  return {
    title,
    markdown,
    markdownPath,
    imagePaths,
  };
}

async function downloadArticleImages(dom: JSDOM, pageUrl: string, oldDirPath: string) {
  const imageDir = path.join(oldDirPath, "images");
  const urls = Array.from(dom.window.document.querySelectorAll("img"))
    .map((image) => image.getAttribute("src") || image.getAttribute("data-src") || "")
    .filter(Boolean)
    .map((src) => new URL(src, pageUrl).toString())
    .filter((src) => src.startsWith("http"))
    .slice(0, 5);

  if (urls.length === 0) {
    return [];
  }

  await fs.mkdir(imageDir, { recursive: true });
  const imagePaths: string[] = [];

  for (const [index, imageUrl] of urls.entries()) {
    const extension = imageExtension(imageUrl);
    const outputPath = path.join(imageDir, `${String(index + 1).padStart(2, "0")}${extension}`);
    await systemDownloadFile(imageUrl, outputPath);
    imagePaths.push(outputPath);
  }

  return imagePaths;
}

function imageExtension(url: string) {
  const pathname = new URL(url).pathname.toLowerCase();

  if (pathname.endsWith(".png")) return ".png";
  if (pathname.endsWith(".webp")) return ".webp";
  if (pathname.endsWith(".gif")) return ".gif";
  return ".jpg";
}
