import fs from "node:fs/promises";
import path from "node:path";
import { isPlatformAdapterAvailable, orderPublishPlatforms, platformIdSchema, type PlatformId } from "./platforms";
import type { SuccessfulPublishResult } from "./publisher";
import type { CollectorItem } from "./types";

export function resolvePublishDir(item: CollectorItem, platform: string) {
  const normalized = normalizePlatform(platform);
  const parsed = platformIdSchema.safeParse(normalized);
  const artifact = parsed.success ? item.platformArtifacts[parsed.data] : undefined;
  if (artifact?.dir) return artifact.dir;
  if (Object.keys(item.platformArtifacts).length === 0 && item.newDir) return item.newDir;
  throw new Error(`发布产物缺失：${platform}`);
}

export async function publishPlatformArtifacts(
  item: CollectorItem,
  platforms: string[],
  publish: (dir: string, platform: PlatformId) => Promise<SuccessfulPublishResult>,
  onSuccess?: (result: SuccessfulPublishResult) => Promise<void>,
) {
  const results: SuccessfulPublishResult[] = [];
  const failures: Array<{ platform: PlatformId; message: string; details?: string }> = [];
  const platformIds = platforms.map((platform) => platformIdSchema.parse(normalizePlatform(platform)));

  for (const platform of orderPublishPlatforms(platformIds)) {
    let result: SuccessfulPublishResult;
    try {
      result = await publish(resolvePublishDir(item, platform), platform);
    } catch (error) {
      const candidate = error as { message?: string; details?: string };
      failures.push({
        platform,
        message: candidate?.message || String(error),
        details: candidate?.details || "",
      });
      continue;
    }
    results.push(result);
    try {
      await onSuccess?.(result);
    } catch (error) {
      const candidate = error as { message?: string; details?: string };
      failures.push({
        platform,
        message: `平台已发布，但本地成功检查点写入失败：${candidate?.message || String(error)}`,
        details: candidate?.details || "",
      });
    }
  }
  return { results, failures };
}

type PlatformTitleSpec = {
  minChars: number;
  maxChars: number;
  recommendedMaxChars: number;
  measurement: string;
  confidence: "official" | "observed" | "provisional";
  source: string;
};

type PlatformSpec = {
  displayName: string;
  title: PlatformTitleSpec;
  requiredAssets: string[];
  authDomains: string[];
  flow: string[];
  successEvidence: string;
};

type PlatformRegistry = {
  schemaVersion: number;
  verifiedAt: string;
  platforms: Record<string, PlatformSpec>;
};

export type PlatformPublishPlanItem = {
  platform: string;
  displayName: string;
  canonicalTitle: string;
  title: string;
  titleLength: number;
  titleSpec: PlatformTitleSpec;
  requiredAssets: string[];
  flow: string[];
  successEvidence: string;
};

export async function buildPlatformPublishPlan(
  item: CollectorItem,
  platforms: string[],
  contentFactoryDir: string,
  overrides: Record<string, string> = {},
) {
  const registry = await loadPlatformRegistry(contentFactoryDir);
  for (const platform of platforms) assertPlatformAdapterAvailable(platform);
  await assertSavedLoginState(platforms, registry, contentFactoryDir);
  const plan: PlatformPublishPlanItem[] = [];

  for (const platform of platforms) {
    const id = normalizePlatform(platform);
    const spec = registry.platforms[id];
    if (!spec) throw new Error(`Platform specification not found: ${platform}`);
    const publishDir = resolvePublishDir(item, id);
    await assertPublishAssets(publishDir);
    const canonicalTitle = await readCanonicalTitle(publishDir);
    const title = normalizeTitle(overrides[id] || item.platformTitles[id] || canonicalTitle);
    const titleLength = Array.from(title).length;
    if (titleLength < spec.title.minChars || titleLength > spec.title.maxChars) {
      throw new Error(
        `${spec.displayName} 标题长度必须为 ${spec.title.minChars}-${spec.title.maxChars} 字，当前 ${titleLength} 字：${title}`,
      );
    }
    plan.push({
      platform: id,
      displayName: spec.displayName,
      canonicalTitle,
      title,
      titleLength,
      titleSpec: spec.title,
      requiredAssets: spec.requiredAssets,
      flow: spec.flow,
      successEvidence: spec.successEvidence,
    } satisfies PlatformPublishPlanItem);
  }
  return {
    schemaVersion: 1,
    registryVerifiedAt: registry.verifiedAt,
    canonicalTitle: plan[0]?.canonicalTitle || "",
    platforms: plan,
  };
}

async function assertPublishAssets(newDir: string) {
  const entries = await fs.readdir(newDir, { withFileTypes: true });
  const hasMarkdown = entries.some((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"));
  const hasCover = entries.some((entry) => entry.isFile() && /\.(?:png|jpe?g|webp|gif)$/i.test(entry.name));
  const missing = [!hasMarkdown ? "Markdown 文档" : "", !hasCover ? "封面图" : ""].filter(Boolean);
  if (missing.length) {
    throw new Error(`发布素材不完整，缺少：${missing.join("、")}`);
  }
}

async function assertSavedLoginState(platforms: string[], registry: PlatformRegistry, contentFactoryDir: string) {
  const statePath = path.join(contentFactoryDir, ".playwright", "ltool-edge-state.json");
  let state: { cookies?: Array<{ domain?: string; expires?: number }> };
  try {
    state = JSON.parse(await fs.readFile(statePath, "utf8"));
  } catch {
    throw new Error("未找到平台登录态，请先打开登录窗口并保存登录状态");
  }
  const cookies = Array.isArray(state.cookies) ? state.cookies : [];
  const nowSeconds = Date.now() / 1000;
  const missing = platforms.filter((platform) => {
    const id = normalizePlatform(platform);
    const spec = registry.platforms[id];
    return !spec || !cookies.some((cookie) => {
      const domain = cookie.domain || "";
      const domainMatched = spec.authDomains.some((expected) => domain === expected || domain.endsWith(expected));
      const notExpired = !cookie.expires || cookie.expires < 0 || cookie.expires > nowSeconds;
      return domainMatched && notExpired;
    });
  });
  if (missing.length) {
    throw new Error(`以下平台未保存有效登录态：${missing.join("、")}`);
  }
}

export async function writePlatformPublishManifest(
  item: CollectorItem,
  platforms: string[],
  contentFactoryDir: string,
  overrides: Record<string, string> = {},
) {
  const plan = await buildPlatformPublishPlan(item, platforms, contentFactoryDir, overrides);
  const manifestPaths: Record<string, string> = {};

  for (const entry of plan.platforms) {
    const manifest = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      canonicalTitle: entry.canonicalTitle,
      platforms: { [entry.platform]: { title: entry.title } },
    };
    const target = path.join(resolvePublishDir(item, entry.platform), "publish-manifest.json");
    const temporary = `${target}.${process.pid}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(manifest, null, 2) + "\n", "utf8");
    await fs.rename(temporary, target);
    manifestPaths[entry.platform] = target;
  }
  return { plan, manifestPaths, manifestPath: Object.values(manifestPaths)[0] || "" };
}

async function loadPlatformRegistry(contentFactoryDir: string) {
  const registryPath = path.join(contentFactoryDir, "Ltool", "platform-specs.json");
  const registry = JSON.parse(await fs.readFile(registryPath, "utf8")) as PlatformRegistry;
  if (registry.schemaVersion !== 1 || !registry.platforms) {
    throw new Error(`Invalid platform registry: ${registryPath}`);
  }
  return registry;
}

async function readCanonicalTitle(newDir: string) {
  const entries = await fs.readdir(newDir, { withFileTypes: true });
  const markdownEntry = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
    .sort((left, right) => left.name.localeCompare(right.name))[0];
  if (!markdownEntry) throw new Error(`发布目录没有 Markdown 文档：${newDir}`);
  const markdown = await fs.readFile(path.join(newDir, markdownEntry.name), "utf8");
  const heading = markdown.match(/^#\s+(.+)$/m)?.[1];
  return normalizeTitle(heading || path.basename(markdownEntry.name, path.extname(markdownEntry.name)));
}

function normalizePlatform(platform: string) {
  return platform === "weixin" ? "wechat" : platform;
}

function assertPlatformAdapterAvailable(platform: string) {
  const normalized = normalizePlatform(platform);
  const parsed = platformIdSchema.safeParse(normalized);
  if (parsed.success && !isPlatformAdapterAvailable(parsed.data)) {
    throw new Error(`录入脚本尚未接入：${parsed.data}`);
  }
}

function normalizeTitle(value: string) {
  return String(value || "").replace(/\s+/g, " ").trim();
}
