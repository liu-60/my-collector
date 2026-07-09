import { NextResponse } from "next/server";
import { restartRuntimeDependencies } from "@/lib/system-status";

export const runtime = "nodejs";

export async function POST() {
  try {
    return NextResponse.json(await restartRuntimeDependencies());
  } catch (error) {
    const message = error instanceof Error ? error.message : "restart failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
