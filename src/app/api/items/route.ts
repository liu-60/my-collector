import { NextResponse } from "next/server";
import { listCollectorItems } from "@/lib/items";
import { getRedisClient } from "@/lib/redis";

export const runtime = "nodejs";

export async function GET() {
  const redis = await getRedisClient();
  const items = await listCollectorItems(redis);

  return NextResponse.json({ items });
}
