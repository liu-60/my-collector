import { NextResponse } from "next/server";
import { getPublicAppConfig, updateAppConfig } from "@/lib/app-config";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ config: await getPublicAppConfig() });
}

export async function PUT(request: Request) {
  const body = await request.json();
  await updateAppConfig(body);
  return NextResponse.json({ config: await getPublicAppConfig() });
}
