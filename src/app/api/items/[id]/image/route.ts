import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { applyImageArtifactPath, resolveImageArtifactTarget } from "@/lib/image-artifact-target";
import { getCollectorItem, updateCollectorItem } from "@/lib/items";
import { newDir, safeFileName } from "@/lib/paths";
import { hasPublishReadyAssets, hasPublishReadyPlatformArtifacts } from "@/lib/publication";
import { getRedisClient } from "@/lib/redis";

export const runtime = "nodejs";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const redis = await getRedisClient();
  let item = await getCollectorItem(redis, id);

  if (!item) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const form = await request.formData();
  const file = form.get("image");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "image is required" }, { status: 400 });
  }

  if (!ALLOWED_TYPES.has(file.type)) {
    return NextResponse.json({ error: "unsupported image type" }, { status: 400 });
  }

  let target;
  try {
    target = resolveImageArtifactTarget(item, new URL(request.url).searchParams.get("platform"));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "invalid platform" }, { status: 400 });
  }

  const outputDir = target.kind === "legacy" ? target.dir || newDir(item.number) : target.dir;
  await fs.mkdir(outputDir, { recursive: true });
  const extension = extensionFor(file.type);
  const outputPath = path.join(outputDir, `${safeFileName(file.name.replace(/\.[^.]+$/, ""))}${extension}`);
  await fs.writeFile(outputPath, Buffer.from(await file.arrayBuffer()));

  item = applyImageArtifactPath(item, { ...target, dir: outputDir }, outputPath);
  if (target.kind === "legacy") item = { ...item, artifactUrl: path.dirname(outputDir) };

  const ready = target.kind === "platform"
    ? await hasPublishReadyPlatformArtifacts(item, Object.keys(item.platformArtifacts) as Array<keyof typeof item.platformArtifacts>)
    : await hasPublishReadyAssets(item);
  if (ready) {
    item = { ...item, status: "pending_publish" };
  }

  await updateCollectorItem(redis, item);

  return NextResponse.json({ item, imagePath: outputPath });
}

function extensionFor(type: string) {
  if (type === "image/png") return ".png";
  if (type === "image/webp") return ".webp";
  if (type === "image/gif") return ".gif";
  return ".jpg";
}
