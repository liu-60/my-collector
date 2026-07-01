import fs from "node:fs/promises";
import path from "node:path";
import type { CollectorItem } from "./types";

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif"]);

export async function hasPublishReadyAssets(item: CollectorItem) {
  if (!item.newDir) {
    return false;
  }

  const entries = await fs.readdir(item.newDir, { withFileTypes: true });
  const hasMarkdown = entries.some((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"));
  const hasImage = entries.some(
    (entry) => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()),
  );

  return hasMarkdown && hasImage;
}
