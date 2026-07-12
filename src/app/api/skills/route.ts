import { NextResponse } from "next/server";
import { listContentSkillSummaries } from "@/lib/content-skills";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ skills: await listContentSkillSummaries() });
}
