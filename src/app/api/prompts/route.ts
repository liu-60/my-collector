import { NextResponse } from "next/server";
import { getPromptLibrary, setPromptLibrary, type PromptKey } from "@/lib/prompt";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ prompts: await getPromptLibrary() });
}

export async function PUT(request: Request) {
  const body = await request.json();
  const prompts = body.prompts ?? body;
  const input: Partial<Record<PromptKey, string>> = {};

  for (const key of ["article_main", "article_format", "article_repair"] as PromptKey[]) {
    const value = prompts?.[key];
    if (typeof value === "string") input[key] = value;
    if (value && typeof value.content === "string") input[key] = value.content;
  }

  return NextResponse.json({ prompts: await setPromptLibrary(input) });
}
