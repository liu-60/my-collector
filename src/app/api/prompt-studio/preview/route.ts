import { NextResponse } from "next/server";
import { z } from "zod";
import { resolvePromptComposition, type ResolvePromptCompositionInput } from "@/lib/prompt-composition";
import {
  getPromptStudioLibrary,
  listPublicBotBindings,
  promptStudioLibrarySchema,
  type PromptStudioLibrary,
} from "@/lib/prompt-studio";
import { platformIdSchema } from "@/lib/platforms";
import { loadTelegramBotBindings, type TelegramBotBinding } from "@/lib/telegram-bots";
import { isExpectedPromptStudioInputError, parseRequest } from "../route";

export const runtime = "nodejs";

const previewRequestSchema = z.object({
  botKey: z.string().min(1),
  platformId: platformIdSchema,
  library: promptStudioLibrarySchema.optional(),
}).strict();

type PromptStudioPreviewDependencies = {
  getLibrary: () => Promise<PromptStudioLibrary>;
  loadBindings: () => Promise<TelegramBotBinding[]>;
  resolveComposition: (input: ResolvePromptCompositionInput) => ReturnType<typeof resolvePromptComposition>;
};

const defaultDependencies: PromptStudioPreviewDependencies = {
  getLibrary: getPromptStudioLibrary,
  loadBindings: loadTelegramBotBindings,
  resolveComposition: resolvePromptComposition,
};

export function createPromptStudioPreviewHandler(
  dependencies: PromptStudioPreviewDependencies = defaultDependencies,
) {
  return async (request: Request) => {
    const parsed = await parseRequest(request, previewRequestSchema);
    if (!parsed.success) return parsed.response;

    try {
      const bot = listPublicBotBindings(await dependencies.loadBindings())
        .find((candidate) => candidate.key === parsed.data.botKey);
      if (!bot) {
        return NextResponse.json({ error: "未找到所选机器人。" }, { status: 404 });
      }
      if (!bot.platforms.includes(parsed.data.platformId)) {
        return NextResponse.json({ error: "该平台不属于所选机器人。" }, { status: 400 });
      }

      const library = parsed.data.library ?? await dependencies.getLibrary();
      const composition = await dependencies.resolveComposition({
        library,
        personaId: bot.personaId,
        platformId: parsed.data.platformId,
      });
      return NextResponse.json({ composition, bot });
    } catch (error) {
      if (isExpectedPromptStudioInputError(error)) {
        return NextResponse.json({ error: "提示词预览参数无效。请检查所选 Skills。" }, { status: 400 });
      }
      return NextResponse.json({ error: "无法生成提示词预览。" }, { status: 500 });
    }
  };
}

export const POST = createPromptStudioPreviewHandler();
