import fs from "node:fs/promises";
import path from "node:path";
import { generatePlatformTitles, type GeneratedPlatformTitles } from "./llm";
import { resolvePublishDir } from "./platform-publishing";
import { platformIdSchema } from "./platforms";
import type { CollectorItem } from "./types";

type GeneratePlatformTitles = (input: {
  articleTitle: string;
  articleMarkdown: string;
}) => Promise<GeneratedPlatformTitles>;

type EnsurePublishTitlesOptions = {
  item: CollectorItem;
  platforms: string[];
  overrides?: Record<string, string>;
  generate?: GeneratePlatformTitles;
};

export async function ensurePublishTitles({
  item,
  platforms,
  overrides = {},
  generate = generatePlatformTitles,
}: EnsurePublishTitlesOptions) {
  const normalizedPlatforms = Array.from(new Set(platforms.map(normalizePlatform)));
  const normalizedOverrides = Object.fromEntries(
    Object.entries(overrides).map(([platform, title]) => [normalizePlatform(platform), normalizeTitle(title)]),
  );
  const repairPlatforms = normalizedPlatforms.filter((platform) => {
    const title = normalizedOverrides[platform] || item.platformTitles[platform] || "";
    return !isPreferredPlatformTitle(platform, title);
  });

  if (repairPlatforms.length === 0) {
    return { item, overrides: normalizedOverrides, repaired: false };
  }

  const platformTitles = { ...item.platformTitles };
  const repairedOverrides = { ...normalizedOverrides };
  const hasDistinctArtifacts = repairPlatforms.some((platform) => {
    const parsed = platformIdSchema.safeParse(platform);
    return parsed.success && Boolean(item.platformArtifacts[parsed.data]?.dir);
  });

  if (hasDistinctArtifacts) {
    for (const platform of repairPlatforms) {
      const generated = await generateTitlesFromPlatformArticle(item, platform, generate);
      applyGeneratedTitle(platform, generated, platformTitles, normalizedOverrides, repairedOverrides);
    }
  } else {
    const generated = await generateTitlesFromPlatformArticle(item, repairPlatforms[0], generate);
    for (const platform of repairPlatforms) {
      applyGeneratedTitle(platform, generated, platformTitles, normalizedOverrides, repairedOverrides);
    }
  }

  return {
    item: { ...item, platformTitles },
    overrides: repairedOverrides,
    repaired: true,
  };
}

export function isPreferredPlatformTitle(platform: string, title: string) {
  const length = Array.from(normalizeTitle(title)).length;
  const normalizedPlatform = normalizePlatform(platform);
  if (normalizedPlatform === "toutiao" || normalizedPlatform === "baijiahao") {
    return length >= 8 && length <= 25;
  }
  if (normalizedPlatform === "wechat") {
    return length >= 26 && length <= 35;
  }
  return true;
}

async function readArticleMarkdown(item: CollectorItem, platform: string) {
  const publishDir = resolvePublishDir(item, platform);
  const parsedPlatform = platformIdSchema.safeParse(platform === "weixin" ? "wechat" : platform);
  const artifactMarkdownPath = parsedPlatform.success
    ? item.platformArtifacts[parsedPlatform.data]?.markdownPath
    : "";
  const preferredMarkdownPath = artifactMarkdownPath || item.newMarkdownPath;

  if (preferredMarkdownPath && isPathInside(publishDir, preferredMarkdownPath)) {
    try {
      return await fs.readFile(preferredMarkdownPath, "utf8");
    } catch {
      // Fall through to the publish directory for migrated records with stale paths.
    }
  }

  const entries = await fs.readdir(publishDir, { withFileTypes: true });
  const markdown = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
    .sort((left, right) => left.name.localeCompare(right.name))[0];
  if (!markdown) throw new Error(`发布目录没有 Markdown 文档：${publishDir}`);
  return fs.readFile(path.join(publishDir, markdown.name), "utf8");
}

async function generateTitlesFromPlatformArticle(
  item: CollectorItem,
  platform: string,
  generate: GeneratePlatformTitles,
) {
  const articleMarkdown = await readArticleMarkdown(item, platform);
  const articleTitle = normalizeTitle(articleMarkdown.match(/^#\s+(.+)$/m)?.[1] || "untitled");
  return generate({ articleTitle, articleMarkdown });
}

function applyGeneratedTitle(
  platform: string,
  generated: GeneratedPlatformTitles,
  platformTitles: Record<string, string>,
  normalizedOverrides: Record<string, string>,
  repairedOverrides: Record<string, string>,
) {
  const title = platform === "wechat" ? generated.wechatTitle : generated.shortTitle;
  platformTitles[platform] = title;
  if (Object.hasOwn(normalizedOverrides, platform)) repairedOverrides[platform] = title;
}

function isPathInside(rootDir: string, candidatePath: string) {
  const relative = path.relative(path.resolve(rootDir), path.resolve(candidatePath));
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function normalizePlatform(platform: string) {
  return platform === "weixin" ? "wechat" : platform;
}

function normalizeTitle(title: string) {
  return String(title || "").replace(/\s+/g, " ").trim();
}
