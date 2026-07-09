import { NextResponse } from "next/server";
import { getSystemStatus } from "@/lib/system-status";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(await getSystemStatus());
}
