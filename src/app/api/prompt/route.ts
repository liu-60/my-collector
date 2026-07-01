import { NextResponse } from "next/server";
import { getPrompt, setPrompt } from "@/lib/prompt";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ prompt: await getPrompt() });
}

export async function PUT(request: Request) {
  const body = (await request.json()) as { prompt?: string };
  const prompt = body.prompt?.trim();

  if (!prompt) {
    return NextResponse.json({ error: "prompt is required" }, { status: 400 });
  }

  await setPrompt(prompt);
  return NextResponse.json({ prompt });
}
