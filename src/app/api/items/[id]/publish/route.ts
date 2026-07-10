import { NextResponse } from "next/server";
import { z } from "zod";
import { getCollectorItemPublishPlan, PublishConflictError, publishCollectorItem } from "@/lib/publish-service";

export const runtime = "nodejs";

const publishBodySchema = z.object({
  platformTitles: z.object({
    toutiao: z.string().optional(),
    baijiahao: z.string().optional(),
    wechat: z.string().optional(),
  }).strict().optional(),
});

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    return NextResponse.json(await getCollectorItemPublishPlan(id));
  } catch (error) {
    const message = error instanceof Error ? error.message : "publish plan failed";
    return NextResponse.json({ error: message }, { status: message === "not found" ? 404 : 400 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const dryRun = searchParams.get("dryRun") === "1";
  const rawBody = await request.text();
  let body: unknown = {};
  if (rawBody.trim()) {
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "request body must be valid JSON" }, { status: 400 });
    }
  }
  const bodyResult = publishBodySchema.safeParse(body);
  if (!bodyResult.success) {
    return NextResponse.json({ error: "platformTitles must contain string titles" }, { status: 400 });
  }

  try {
    return NextResponse.json(await publishCollectorItem(id, { dryRun, platformTitles: bodyResult.data.platformTitles }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "publish failed";
    const status = error instanceof PublishConflictError
      ? 409
      : message === "not found"
        ? 404
        : message === "newDir is missing"
          ? 400
          : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
