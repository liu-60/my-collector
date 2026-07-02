import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { deleteCollectorItem, getCollectorItem } from "@/lib/items";
import { itemRoot, mainDocRoot } from "@/lib/paths";
import { getRedisClient } from "@/lib/redis";

export const runtime = "nodejs";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const redis = await getRedisClient();
  const item = await getCollectorItem(redis, id);

  if (!item) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const root = path.resolve(mainDocRoot);
  const target = path.resolve(item.artifactUrl || itemRoot(item.number));

  if (!target.startsWith(root + path.sep)) {
    return NextResponse.json(
      { error: `Refuse to delete outside MAIN_DOC_ROOT: ${target}` },
      { status: 400 },
    );
  }

  await fs.rm(target, { recursive: true, force: true });
  await deleteCollectorItem(redis, id);
  return NextResponse.json({ ok: true });
}
