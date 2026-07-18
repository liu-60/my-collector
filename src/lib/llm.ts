import fs from "node:fs/promises";
import path from "node:path";
import { getAppConfig } from "./app-config";
import type { ContentOutputFormat } from "./content-skills";
import { saveLlmLog } from "./llm-logs";
import { safeFileName } from "./paths";
import { personaIdSchema, type PersonaId } from "./personas";
import type { PlatformId } from "./platforms";
import { resolvePromptComposition } from "./prompt-composition";
import type { PromptStudioLibrary } from "./prompt-studio";
import { systemPostJson } from "./system-http";
import { evaluateArticleQuality, QUALITY_THRESHOLD, type ArticleQualityIssue } from "./article-quality";

type ChatCompletionResponse = {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
};

type ChatMessage = {
  role: "system" | "user";
  content: string;
};

export type GeneratedArticle = {
  title: string;
  markdown: string;
  markdownPath: string;
  imagePrompt: string;
  // Optional for backward-compatible test and extension injectors; the built-in generator always sets it.
  contentFormat?: ContentOutputFormat;
  qualityScore?: number;
  qualityIssues?: ArticleQualityIssue[];
  qualityRevisionCount?: number;
};

export type GeneratedPlatformTitles = {
  shortTitle: string;
  wechatTitle: string;
};

export type ArticleGenerationInput = {
  sourceMarkdown: string;
  platform: PlatformId;
  outputDir: string;
  personaId?: PersonaId;
  promptLibrary?: PromptStudioLibrary;
};

type CompleteArticle = (
  messages: ChatMessage[],
  purpose: "文章生成" | "文章输出格式修复",
  temperature: number,
) => Promise<string>;

export async function generateArticleWithDeepSeek(input: ArticleGenerationInput) {
  const config = await getAppConfig();
  const apiBase = config.llmApiBaseUrl.replace(/\/$/, "");
  const apiKey = config.llmApiKey;
  const model = config.llmModel;

  if (!apiKey) {
    throw new Error("LLM API key is not configured.");
  }

  return generateArticleWithCompletion(input, async (messages, purpose, temperature) => {
    const response = await callChatCompletion({
      purpose,
      apiBase,
      apiKey,
      model,
      temperature,
      messages,
    });
    return extractContent(response, purpose === "文章生成"
      ? "文章生成失败：模型没有返回正文。"
      : "文章生成失败：模型修复输出为空。");
  });
}

export async function generateArticleWithCompletion(
  input: ArticleGenerationInput,
  complete: CompleteArticle,
) {
  const personaId = personaIdSchema.parse(input.personaId ?? "ai-developer");
  const composition = await resolvePromptComposition({
    personaId,
    platformId: input.platform,
    library: input.promptLibrary,
  });
  const { outputFormat, repairPrompt, systemPrompt } = composition;
  await fs.mkdir(input.outputDir, { recursive: true });

  const combinedContent = await complete([
    {
      role: "system",
      content: systemPrompt,
    },
    {
      role: "user",
      content: `请基于以下采集到的 Markdown 参考内容生成新文章：\n\n${input.sourceMarkdown}`,
    },
  ], "文章生成", 0.7);
  let parsed = await parseOrRepairTaggedContent({
    combinedContent,
    repairPrompt,
    complete,
  });
  let quality = evaluateArticleQuality({
    platform: input.platform,
    contentFormat: outputFormat,
    markdown: parsed.markdown,
  });
  let qualityRevisionCount = 0;

  if (quality.score < QUALITY_THRESHOLD) {
    try {
      const revisedContent = await complete([
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: [
            "请基于原始采集内容重写下方草稿，并严格遵守系统提示词中的输出协议。",
            "原始采集内容：",
            input.sourceMarkdown,
            "待改进草稿：",
            parsed.markdown,
            "确定性结构检查发现：",
            quality.issues.map((item) => `- ${item.message}`).join("\n"),
          ].join("\n\n"),
        },
      ], "文章生成", 0.7);
      const revised = await parseOrRepairTaggedContent({
        combinedContent: revisedContent,
        repairPrompt,
        complete,
      });
      parsed = revised;
      quality = evaluateArticleQuality({
        platform: input.platform,
        contentFormat: outputFormat,
        markdown: parsed.markdown,
      });
      qualityRevisionCount = 1;
    } catch {
      // A completed first draft remains reviewable even when the optional improvement pass fails.
    }
  }
  const markdown = parsed.markdown;
  const title = normalizeTitle(extractTitle(markdown));
  const extension = outputFormat === "plain_text" ? ".txt" : ".md";
  const markdownPath = path.join(input.outputDir, `${safeFileName(title)}${extension}`);
  const content = outputFormat === "plain_text"
    ? markdown.trim()
    : normalizeMarkdownTitle(markdown, title).trim();
  await fs.writeFile(markdownPath, content + "\n", "utf8");

  return {
    title,
    markdown,
    markdownPath,
    imagePrompt: parsed.imagePrompt,
    contentFormat: outputFormat,
    qualityScore: quality.score,
    qualityIssues: quality.issues,
    qualityRevisionCount,
  } satisfies GeneratedArticle;
}

async function callChatCompletion(input: {
  purpose: string;
  apiBase: string;
  apiKey: string;
  model: string;
  temperature: number;
  messages: ChatMessage[];
}) {
  const startedAt = new Date();
  try {
    const response = await systemPostJson<ChatCompletionResponse>(
      `${input.apiBase}/chat/completions`,
      {
        Authorization: `Bearer ${input.apiKey}`,
      },
      {
        model: input.model,
        temperature: input.temperature,
        messages: input.messages,
      },
    );
    const finishedAt = new Date();
    await saveLlmLog({
      purpose: input.purpose,
      model: input.model,
      temperature: input.temperature,
      status: "success",
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      messages: input.messages,
      responsePreview: extractContent(response, "").slice(0, 4000),
    });
    return response;
  } catch (error) {
    const finishedAt = new Date();
    await saveLlmLog({
      purpose: input.purpose,
      model: input.model,
      temperature: input.temperature,
      status: "failed",
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      messages: input.messages,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

async function parseOrRepairTaggedContent(input: {
  combinedContent: string;
  repairPrompt: string;
  complete: CompleteArticle;
}) {
  try {
    return parseTaggedContent(input.combinedContent);
  } catch {
    const repaired = await input.complete(
      [
        {
          role: "system",
          content: input.repairPrompt,
        },
        {
          role: "user",
          content: input.combinedContent,
        },
      ],
      "文章输出格式修复",
      0,
    );
    return parseTaggedContent(repaired);
  }
}

function parseTaggedContent(content: string) {
  return {
    markdown: extractTaggedContent(content, "ARTICLE"),
    imagePrompt: extractTaggedContent(content, "IMAGE_PROMPT").replace(/\s+/g, " ").trim().slice(0, 50),
  };
}

function extractTaggedContent(content: string, tag: string) {
  const match = content.match(new RegExp(`<${tag}>\\s*([\\s\\S]*?)\\s*</${tag}>`, "i"));

  if (!match?.[1]?.trim()) {
    throw new Error(`模型输出缺少 ${tag} 标签。`);
  }

  return match[1].trim();
}

function extractContent(response: ChatCompletionResponse, errorMessage: string) {
  const content = response.choices?.[0]?.message?.content?.trim();

  if (!content && errorMessage) {
    throw new Error(errorMessage);
  }

  return content || "";
}

function extractTitle(markdown: string) {
  const heading = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim();

  if (heading) {
    return heading;
  }

  return markdown
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, "").trim())
    .find(Boolean) || "untitled";
}

export async function generatePlatformTitles(input: {
  articleTitle: string;
  articleMarkdown: string;
}) {
  const config = await getAppConfig();
  if (!config.llmApiKey) throw new Error("LLM API key is not configured.");
  const apiBase = config.llmApiBaseUrl.replace(/\/$/, "");

  return generatePlatformTitlesWithCompletion(input, async (messages, attempt) => {
    const response = await callChatCompletion({
      purpose: `平台标题生成-第${attempt}次`,
      apiBase,
      apiKey: config.llmApiKey,
      model: config.llmModel,
      temperature: 0.5,
      messages,
    });
    return extractContent(response, "平台标题生成失败：模型没有返回内容。");
  });
}

export async function generatePlatformTitlesWithCompletion(
  input: { articleTitle: string; articleMarkdown: string },
  complete: (messages: ChatMessage[], attempt: number) => Promise<string>,
) {
  let feedback = "";
  let lastError = "";

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const content = await complete([
        {
          role: "system",
          content: [
            "你是中文内容平台标题编辑。只返回一个 JSON 对象，不要 Markdown 代码块或解释。",
            '格式：{"shortTitle":"...","wechatTitle":"..."}',
            "shortTitle 必须为 8-25 个 Unicode 字符，供头条号和百家号共同使用。",
            "wechatTitle 必须为 26-35 个 Unicode 字符，供微信公众号使用。",
            "两个标题必须忠于文章事实、语义完整、有吸引力，不得用截断、省略号或虚假夸张来凑字数。",
            feedback ? `上一次输出不合规：${feedback}。请修正后重新生成。` : "",
          ].filter(Boolean).join("\n"),
        },
        {
          role: "user",
          content: `原始标题：${input.articleTitle}\n\n文章内容：\n${input.articleMarkdown.slice(0, 5000)}`,
        },
      ], attempt);
      return parsePlatformTitles(content);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      feedback = lastError;
    }
  }

  throw new Error(`平台标题连续 3 次生成不合规：${lastError}`);
}

export function parsePlatformTitles(content: string): GeneratedPlatformTitles {
  const json = content.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error("模型输出不是 JSON 对象");
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error("模型输出 JSON 无法解析");
  }
  const object = value as Record<string, unknown>;
  const shortTitle = normalizeTitle(String(object.shortTitle || ""));
  const wechatTitle = normalizeTitle(String(object.wechatTitle || ""));
  const shortLength = Array.from(shortTitle).length;
  const wechatLength = Array.from(wechatTitle).length;
  const errors = [
    shortLength < 8 || shortLength > 25 ? `短标题应为 8-25 字，实际 ${shortLength} 字` : "",
    wechatLength < 26 || wechatLength > 35 ? `微信标题应为 26-35 字，实际 ${wechatLength} 字` : "",
  ].filter(Boolean);
  if (errors.length) throw new Error(errors.join("；"));
  return { shortTitle, wechatTitle };
}

function normalizeTitle(title: string) {
  return title.replace(/\s+/g, " ").trim() || "untitled";
}

function normalizeMarkdownTitle(markdown: string, title: string) {
  if (/^#\s+.+$/m.test(markdown)) {
    return markdown.replace(/^#\s+.+$/m, `# ${title}`);
  }

  return `# ${title}\n\n${markdown}`;
}
