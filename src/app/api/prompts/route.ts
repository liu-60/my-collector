import { NextResponse } from "next/server";
import { getPromptLibrary, setPlatformPromptLibrary } from "@/lib/prompt";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ prompts: await getPromptLibrary() });
}

export async function PUT(request: Request) {
  const body = await request.json();
  const prompts = body.prompts ?? body;
  return NextResponse.json({ prompts: await setPlatformPromptLibrary(prompts) });
}
