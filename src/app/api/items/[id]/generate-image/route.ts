import { NextResponse } from "next/server";
import { generateImageToDir } from "@/lib/image-generation";
import { getCollectorItem, updateCollectorItem } from "@/lib/items";
import { newDir } from "@/lib/paths";
import { hasPublishReadyAssets } from "@/lib/publication";
import { getRedisClient } from "@/lib/redis";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const redis = await getRedisClient();
  let item = await getCollectorItem(redis, id);

  if (!item) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  if (!item.imagePrompt) {
    return NextResponse.json({ error: "imagePrompt is missing" }, { status: 400 });
  }

  const itemNewDir = item.newDir || newDir(item.number);
  const imagePath = await generateImageToDir(item.imagePrompt, itemNewDir);
  item = {
    ...item,
    newDir: itemNewDir,
    artifactUrl: item.artifactUrl || itemNewDir.replace(/\\new$/, ""),
    generatedImagePath: imagePath,
  };

  if (await hasPublishReadyAssets(item)) {
    item = { ...item, status: "pending_publish" };
  }

  await updateCollectorItem(redis, item);
  return NextResponse.json({ item, imagePath });
}
