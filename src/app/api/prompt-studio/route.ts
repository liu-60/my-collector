import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ContentSkillValidationError,
  listContentSkillSummaries,
  type ContentSkillSummary,
} from "@/lib/content-skills";
import {
  getPromptStudioLibrary,
  listPublicBotBindings,
  promptStudioLibrarySchema,
  setPromptStudioLibrary,
  type PromptStudioLibrary,
} from "@/lib/prompt-studio";
import { loadTelegramBotBindings, type TelegramBotBinding } from "@/lib/telegram-bots";

export const runtime = "nodejs";

const updateRequestSchema = z.object({
  library: promptStudioLibrarySchema,
}).strict();

type PromptStudioRouteDependencies = {
  getLibrary: () => Promise<PromptStudioLibrary>;
  setLibrary: (library: PromptStudioLibrary) => Promise<PromptStudioLibrary>;
  loadBindings: () => Promise<TelegramBotBinding[]>;
  listSkills: () => Promise<ContentSkillSummary[]>;
};

const defaultDependencies: PromptStudioRouteDependencies = {
  getLibrary: getPromptStudioLibrary,
  setLibrary: setPromptStudioLibrary,
  loadBindings: loadTelegramBotBindings,
  listSkills: listContentSkillSummaries,
};

export function createPromptStudioRouteHandlers(
  dependencies: PromptStudioRouteDependencies = defaultDependencies,
) {
  return {
    get: async () => {
      try {
        const [library, bindings, skills] = await Promise.all([
          dependencies.getLibrary(),
          dependencies.loadBindings(),
          dependencies.listSkills(),
        ]);
        return NextResponse.json({
          library,
          bots: listPublicBotBindings(bindings),
          skills,
        });
      } catch {
        return NextResponse.json({ error: "无法读取提示词工作台配置。" }, { status: 500 });
      }
    },
    put: async (request: Request) => {
      const parsed = await parseRequest(request, updateRequestSchema);
      if (!parsed.success) return parsed.response;

      try {
        return NextResponse.json({ library: await dependencies.setLibrary(parsed.data.library) });
      } catch (error) {
        if (isExpectedPromptStudioInputError(error)) {
          return NextResponse.json({ error: "提示词配置无效。请检查所选 Skills。" }, { status: 400 });
        }
        return NextResponse.json({ error: "无法保存提示词工作台配置。" }, { status: 500 });
      }
    },
  };
}

export function isExpectedPromptStudioInputError(error: unknown) {
  return error instanceof z.ZodError || error instanceof ContentSkillValidationError;
}

const handlers = createPromptStudioRouteHandlers();

export const GET = handlers.get;
export const PUT = handlers.put;

export async function parseRequest<T extends z.ZodType>(request: Request, schema: T): Promise<
  | { success: true; data: z.output<T> }
  | { success: false; response: NextResponse }
> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { success: false, response: NextResponse.json({ error: "请求体必须是 JSON。" }, { status: 400 }) };
  }

  const result = schema.safeParse(body);
  if (!result.success) {
    return {
      success: false,
      response: NextResponse.json({
        error: `请求数据无效：${result.error.issues.map((issue) => issue.message).join("；")}`,
      }, { status: 400 }),
    };
  }
  return { success: true, data: result.data };
}
