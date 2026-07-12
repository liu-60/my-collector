import fs from "node:fs/promises";
import path from "node:path";
import type { PlatformId } from "./platforms";
import type { CollectorItem } from "./types";

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);

export async function hasPublishReadyAssets(input: string | CollectorItem) {
  const dir = typeof input === "string" ? input : input.newDir;
  if (!dir) {
    return false;
  }

  const entries = await fs.readdir(dir, { withFileTypes: true });
  const hasMarkdown = entries.some((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"));
  const hasImage = entries.some(
    (entry) => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()),
  );

  return hasMarkdown && hasImage;
}

export async function hasPublishReadyPlatformArtifacts(item: CollectorItem, platforms: PlatformId[]) {
  const checks = await Promise.all(platforms.map((platform) => {
    const artifact = item.platformArtifacts[platform];
    return artifact?.generationStatus === "generated" && hasPublishReadyAssets(artifact.dir);
  }));

  return checks.every(Boolean);
}
