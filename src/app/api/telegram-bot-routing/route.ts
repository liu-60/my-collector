import { NextResponse } from "next/server";
import { z } from "zod";
import {
  loadTelegramBotBindings,
  updateTelegramBotRouting,
  type TelegramBotBinding,
} from "@/lib/telegram-bots";
import { platformIdSchema } from "@/lib/platforms";

export const runtime = "nodejs";

const requestSchema = z.object({
  bots: z.array(z.object({
    key: z.string().regex(/^[a-z0-9-]+$/),
    platforms: z.array(platformIdSchema)
      .min(1, "must contain at least one platform"),
  }).strict().superRefine((bot, context) => {
    const duplicate = bot.platforms.find((platform, index) => bot.platforms.indexOf(platform) !== index);
    if (duplicate) context.addIssue({ code: "custom", path: ["platforms"], message: `duplicate platform "${duplicate}"` });
  })).min(1, "must contain at least one bot"),
}).strict().superRefine((input, context) => {
  const duplicate = input.bots.find((bot, index) => input.bots.findIndex((candidate) => candidate.key === bot.key) !== index);
  if (duplicate) context.addIssue({ code: "custom", path: ["bots"], message: `duplicate bot key "${duplicate.key}"` });
});

type TelegramBotRoutingRouteDependencies = {
  loadBindings: () => Promise<TelegramBotBinding[]>;
  updateRouting: (input: unknown) => Promise<TelegramBotBinding[]>;
};

const defaultDependencies: TelegramBotRoutingRouteDependencies = {
  loadBindings: loadTelegramBotBindings,
  updateRouting: updateTelegramBotRouting,
};

export function createTelegramBotRoutingRouteHandlers(
  dependencies: TelegramBotRoutingRouteDependencies = defaultDependencies,
) {
  return {
    get: async () => {
      try {
        const bindings = await dependencies.loadBindings();
        return NextResponse.json({
          bots: bindings.map(({ key, personaId, platforms }) => ({ key, personaId, platforms })),
        });
      } catch {
        return NextResponse.json({ error: "无法读取机器人发布路由。" }, { status: 500 });
      }
    },
    put: async (request: Request) => {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return NextResponse.json({ error: "请求体必须是 JSON。" }, { status: 400 });
      }

      const parsed = requestSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: "机器人平台配置无效。" }, { status: 400 });
      }

      try {
        const bindings = await dependencies.updateRouting(parsed.data);
        return NextResponse.json({
          bots: bindings.map(({ key, personaId, platforms }) => ({ key, personaId, platforms })),
        });
      } catch (error) {
        if (error instanceof z.ZodError || error instanceof Error && /routing update.*(missing|unknown) bot/i.test(error.message)) {
          return NextResponse.json({ error: "机器人平台配置无效。" }, { status: 400 });
        }
        return NextResponse.json({ error: "无法保存机器人发布路由。" }, { status: 500 });
      }
    },
  };
}

const handlers = createTelegramBotRoutingRouteHandlers();

export const GET = handlers.get;
export const PUT = handlers.put;
