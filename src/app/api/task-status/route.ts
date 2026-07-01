import { NextResponse } from "next/server";
import { getAutomationTaskStatus } from "@/lib/task-status";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ task: await getAutomationTaskStatus() });
}
