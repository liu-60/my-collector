import { NextResponse } from "next/server";
import { getCollectorItem, updateCollectorItem } from "@/lib/items";
import { PublishSequenceError, publishWithContentFactory } from "@/lib/publisher";
import { getRedisClient } from "@/lib/redis";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const dryRun = searchParams.get("dryRun") === "1";
  const redis = await getRedisClient();
  let item = await getCollectorItem(redis, id);

  if (!item) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  if (!item.newDir) {
    return NextResponse.json({ error: "newDir is missing" }, { status: 400 });
  }

  await updateCollectorItem(redis, { ...item, status: "publishing", errorMessage: "" });

  try {
    const results = await publishWithContentFactory(item.newDir, { dryRun });
    item = await getCollectorItem(redis, id);

    if (!item) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }

    const publishedAt = new Date().toISOString();
    const publishResults = results.map((result) => ({
      platform: result.platform,
      title: result.title || "",
      postUrl: result.postUrl,
      publishedAt,
    }));
    const primary = publishResults[0];
    const updated = {
      ...item,
      status: "published" as const,
      publishUrl: primary?.postUrl || "",
      publishPlatform: publishResults.map((result) => result.platform).join(","),
      publishResults,
      publishedAt,
      errorMessage: "",
    };

    await updateCollectorItem(redis, updated);
    return NextResponse.json({ item: updated, results });
  } catch (error) {
    item = await getCollectorItem(redis, id);

    if (item) {
      const publishedAt = new Date().toISOString();
      const completedResults = error instanceof PublishSequenceError
        ? error.completedResults.map((result) => ({
            platform: result.platform,
            title: result.title || "",
            postUrl: result.postUrl,
            publishedAt,
          }))
        : item.publishResults;

      await updateCollectorItem(redis, {
        ...item,
        status: "failed",
        publishUrl: completedResults[0]?.postUrl || item.publishUrl,
        publishPlatform: completedResults.length
          ? completedResults.map((result) => result.platform).join(",")
          : item.publishPlatform,
        publishResults: completedResults,
        errorMessage: error instanceof Error ? error.message : "发布失败。",
      });
    }

    return NextResponse.json(
      { error: error instanceof Error ? error.message : "publish failed" },
      { status: 500 },
    );
  }
}
