import { NextResponse } from "next/server";
import { clearTaskLogs, listTaskLogs, type TaskLogStatus } from "@/lib/task-logs";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const itemNumber = Number(searchParams.get("itemNumber"));
  const limit = Number(searchParams.get("limit") || 100);

  return NextResponse.json({
    logs: await listTaskLogs({
      limit,
      itemId: searchParams.get("itemId") || undefined,
      itemNumber: Number.isFinite(itemNumber) ? itemNumber : undefined,
      step: searchParams.get("step") || undefined,
      status: (searchParams.get("status") || undefined) as TaskLogStatus | undefined,
    }),
  });
}

export async function DELETE() {
  return NextResponse.json({ ok: true, count: await clearTaskLogs() });
}
