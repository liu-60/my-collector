import { platformIdSchema, type PlatformId } from "./platforms";
import type { CollectorItem } from "./types";

export type ImageArtifactTarget =
  | { kind: "legacy"; dir: string; imagePrompt: string }
  | { kind: "platform"; platform: PlatformId; dir: string; imagePrompt: string };

export function resolveImageArtifactTarget(item: CollectorItem, rawPlatform: unknown): ImageArtifactTarget {
  if (Object.keys(item.platformArtifacts).length === 0) {
    return { kind: "legacy", dir: item.newDir, imagePrompt: item.imagePrompt };
  }

  const parsed = platformIdSchema.safeParse(rawPlatform);
  if (!parsed.success) throw new Error("platform is required for platform artifacts");

  const artifact = item.platformArtifacts[parsed.data];
  if (!artifact) throw new Error(`platform artifact not found: ${parsed.data}`);
  if (!artifact.dir) throw new Error(`platform artifact directory is missing: ${parsed.data}`);

  return {
    kind: "platform",
    platform: parsed.data,
    dir: artifact.dir,
    imagePrompt: artifact.imagePrompt,
  };
}

export function applyImageArtifactPath(item: CollectorItem, target: ImageArtifactTarget, imagePath: string) {
  if (target.kind === "legacy") {
    return { ...item, newDir: target.dir, generatedImagePath: imagePath };
  }

  return {
    ...item,
    platformArtifacts: {
      ...item.platformArtifacts,
      [target.platform]: {
        ...item.platformArtifacts[target.platform]!,
        coverImagePath: imagePath,
        generationStatus: "generated" as const,
        errorMessage: "",
      },
    },
  };
}
