import { NextResponse } from "next/server";
import { publishCollectorItem } from "@/lib/publish-service";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const dryRun = searchParams.get("dryRun") === "1";

  try {
    return NextResponse.json(await publishCollectorItem(id, { dryRun }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "publish failed";
    const status = message === "not found" ? 404 : message === "newDir is missing" ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
