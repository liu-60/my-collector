import { NextResponse } from "next/server";
import { copyLargestImageToCover, findImagesRecursively } from "@/lib/cover-image";
import { generateImageToDir } from "@/lib/image-generation";
import { getCollectorItem, updateCollectorItem } from "@/lib/items";
import { newDir, oldDir } from "@/lib/paths";
import { hasPublishReadyAssets } from "@/lib/publication";
import { getRedisClient } from "@/lib/redis";
import { saveTaskLog } from "@/lib/task-logs";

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
  let imagePath = "";

  try {
    imagePath = await generateImageToDir(item.imagePrompt, itemNewDir);
  } catch (error) {
    await saveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "image-generation",
      status: "failed",
      message: error instanceof Error ? error.message : "图片生成失败",
    });
  }

  if (!imagePath) {
    imagePath = await useLargestOldImage(item.id, item.number, item.oldDir || oldDir(item.number), itemNewDir);
  }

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

async function useLargestOldImage(itemId: string, itemNumber: number, itemOldDir: string, itemNewDir: string) {
  const oldImages = await findImagesRecursively(itemOldDir);

  try {
    const imagePath = await copyLargestImageToCover(oldImages, itemNewDir);
    await saveTaskLog({
      itemId,
      itemNumber,
      step: "image-fallback",
      status: "success",
      message: `已使用 old 目录最大图片作为封面：${imagePath}`,
    });
    return imagePath;
  } catch (error) {
    await saveTaskLog({
      itemId,
      itemNumber,
      step: "image-fallback",
      status: "failed",
      message: error instanceof Error ? `无图片：${error.message}` : "无图片：old 目录没有可用图片",
    });
    throw error;
  }
}
