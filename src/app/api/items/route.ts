import { NextResponse } from "next/server";
import { listCollectorItems } from "@/lib/items";
import { getRedisClient } from "@/lib/redis";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const requestedLimit = Number(searchParams.get("limit") || 500);
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(Math.trunc(requestedLimit), 1), 5000)
    : 500;
  const redis = await getRedisClient();
  const items = await listCollectorItems(redis, limit);

  return NextResponse.json({ items });
}
