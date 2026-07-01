import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { deleteCollectorItem, getCollectorItem } from "@/lib/items";
import { itemRoot } from "@/lib/paths";
import { getRedisClient } from "@/lib/redis";

export const runtime = "nodejs";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const redis = await getRedisClient();
  const item = await getCollectorItem(redis, id);

  if (!item) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  await fs.rm(item.artifactUrl || itemRoot(item.number), { recursive: true, force: true });
  await deleteCollectorItem(redis, id);
  return NextResponse.json({ ok: true });
}
