import fs from "node:fs/promises";
import path from "node:path";
import { getAppConfig } from "./app-config";
import { saveLlmLog } from "./llm-logs";
import { safeFileName } from "./paths";
import { getPromptLibrary } from "./prompt";
import { systemPostJson } from "./system-http";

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
};

export async function generateArticleWithDeepSeek(input: {
  sourceMarkdown: string;
  prompt?: string;
  newDir: string;
}) {
  const config = await getAppConfig();
  const prompts = await getPromptLibrary();
  const apiBase = config.llmApiBaseUrl.replace(/\/$/, "");
  const apiKey = config.llmApiKey;
  const model = config.llmModel;

  if (!apiKey) {
    throw new Error("LLM API key is not configured.");
  }

  await fs.mkdir(input.newDir, { recursive: true });

  const articleResponse = await callChatCompletion({
    purpose: "文章生成",
    apiBase,
    apiKey,
    model,
    temperature: 0.7,
    messages: [
      {
        role: "system",
        content: `${input.prompt ?? prompts.article_main.content}\n\n${prompts.article_format.content}`,
      },
      {
        role: "user",
        content: `请基于以下采集到的 Markdown 参考内容生成新文章：\n\n${input.sourceMarkdown}`,
      },
    ],
  });

  const combinedContent = extractContent(articleResponse, "文章生成失败：模型没有返回正文。");
  const parsed = await parseOrRepairTaggedContent({
    apiBase,
    apiKey,
    model,
    combinedContent,
    repairPrompt: prompts.article_repair.content,
  });
  const markdown = parsed.markdown;
  const title = limitTitle(extractTitle(markdown));
  const markdownPath = path.join(input.newDir, `${safeFileName(title)}.md`);
  await fs.writeFile(markdownPath, normalizeMarkdownTitle(markdown, title).trim() + "\n", "utf8");

  return {
    title,
    markdown,
    markdownPath,
    imagePrompt: parsed.imagePrompt,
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
  apiBase: string;
  apiKey: string;
  model: string;
  combinedContent: string;
  repairPrompt: string;
}) {
  try {
    return parseTaggedContent(input.combinedContent);
  } catch {
    const repairResponse = await callChatCompletion({
      purpose: "文章输出格式修复",
      apiBase: input.apiBase,
      apiKey: input.apiKey,
      model: input.model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content: input.repairPrompt,
        },
        {
          role: "user",
          content: input.combinedContent,
        },
      ],
    });
    const repaired = extractContent(repairResponse, "文章生成失败：模型修复输出为空。");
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

function limitTitle(title: string) {
  const normalized = title.replace(/\s+/g, " ").trim() || "untitled";
  return Array.from(normalized).slice(0, 25).join("");
}

function normalizeMarkdownTitle(markdown: string, title: string) {
  if (/^#\s+.+$/m.test(markdown)) {
    return markdown.replace(/^#\s+.+$/m, `# ${title}`);
  }

  return `# ${title}\n\n${markdown}`;
}
