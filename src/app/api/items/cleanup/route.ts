import { NextResponse } from "next/server";
import { CleanupConflictError, cleanupTestData } from "@/lib/cleanup";

export const runtime = "nodejs";

export async function DELETE(request: Request) {
  const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";
  try {
    return NextResponse.json(await cleanupTestData({ dryRun }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "测试数据清理失败";
    const status = error instanceof CleanupConflictError ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
