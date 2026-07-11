import { NextResponse } from "next/server";
import { listPublishFailureKnowledge } from "@/lib/publish-failure-knowledge";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ entries: await listPublishFailureKnowledge() });
}
