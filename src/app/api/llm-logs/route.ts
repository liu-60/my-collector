import { NextResponse } from "next/server";
import { clearLlmLogs, listLlmLogs } from "@/lib/llm-logs";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = Number(searchParams.get("limit") || 100);
  return NextResponse.json({ logs: await listLlmLogs(Number.isFinite(limit) ? limit : 100) });
}

export async function DELETE() {
  return NextResponse.json({ ok: true, count: await clearLlmLogs() });
}
