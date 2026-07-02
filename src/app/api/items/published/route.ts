import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { deleteCollectorItem, listCollectorItems } from "@/lib/items";
import { itemRoot, mainDocRoot } from "@/lib/paths";
import { getRedisClient } from "@/lib/redis";

export const runtime = "nodejs";

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const dryRun = searchParams.get("dryRun") === "1";
  const redis = await getRedisClient();
  const items = await listCollectorItems(redis, 10000);
  const publishedItems = items.filter((item) => item.status === "published");
  const removed: Array<{ id: string; number: number; path: string }> = [];
  const root = path.resolve(mainDocRoot);

  for (const item of publishedItems) {
    const target = path.resolve(item.artifactUrl || itemRoot(item.number));

    if (!target.startsWith(root + path.sep)) {
      return NextResponse.json(
        { error: `Refuse to delete outside MAIN_DOC_ROOT: ${target}` },
        { status: 400 },
      );
    }

    if (!dryRun) {
      await fs.rm(target, { recursive: true, force: true });
      await deleteCollectorItem(redis, item.id);
    }
    removed.push({ id: item.id, number: item.number, path: target });
  }

  return NextResponse.json({ ok: true, dryRun, count: removed.length, removed });
}
