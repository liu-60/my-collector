import { NextResponse } from "next/server";
import { listContentSkillSummaries } from "@/lib/content-skills";
import { getPromptLibrary, setPlatformPromptLibrary } from "@/lib/prompt";

export const runtime = "nodejs";

export async function GET() {
  const [prompts, skills] = await Promise.all([
    getPromptLibrary(),
    listContentSkillSummaries(),
  ]);
  return NextResponse.json({ prompts, skills });
}

export async function PUT(request: Request) {
  const body = await request.json();
  const prompts = body.prompts ?? body;
  return NextResponse.json({ prompts: await setPlatformPromptLibrary(prompts) });
}
