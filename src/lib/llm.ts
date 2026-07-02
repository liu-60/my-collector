import fs from "node:fs/promises";
import path from "node:path";
import { getAppConfig } from "./app-config";
import { safeFileName } from "./paths";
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
  prompt: string;
  newDir: string;
}) {
  const config = await getAppConfig();
  const apiBase = config.llmApiBaseUrl.replace(/\/$/, "");
  const apiKey = config.llmApiKey;
  const model = config.llmModel;

  if (!apiKey) {
    throw new Error("LLM API key is not configured.");
  }

  await fs.mkdir(input.newDir, { recursive: true });

  const articleResponse = await callChatCompletion(apiBase, apiKey, model, 0.7, [
    {
      role: "system",
      content: `${input.prompt}

额外输出约束：
1. 必须用以下标签包裹输出：
<ARTICLE>
Markdown 正文
</ARTICLE>
<IMAGE_PROMPT>
50 字以内中文封面生成提示词
</IMAGE_PROMPT>
2. <ARTICLE> 内只放文章 Markdown 正文。
3. <IMAGE_PROMPT> 内只放图片提示词。`,
    },
    {
      role: "user",
      content: `请基于以下采集到的 Markdown 参考内容生成新文章：\n\n${input.sourceMarkdown}`,
    },
  ]);

  const combinedContent = extractContent(articleResponse, "文章生成失败：模型没有返回正文。");
  const parsed = await parseOrRepairTaggedContent({
    apiBase,
    apiKey,
    model,
    combinedContent,
  });
  const markdown = parsed.markdown;
  const title = extractTitle(markdown);
  const markdownPath = path.join(input.newDir, `${safeFileName(title)}.md`);
  await fs.writeFile(markdownPath, markdown.trim() + "\n", "utf8");

  return {
    title,
    markdown,
    markdownPath,
    imagePrompt: parsed.imagePrompt,
  } satisfies GeneratedArticle;
}

async function callChatCompletion(
  apiBase: string,
  apiKey: string,
  model: string,
  temperature: number,
  messages: ChatMessage[],
) {
  return await systemPostJson<ChatCompletionResponse>(
    `${apiBase}/chat/completions`,
    {
      Authorization: `Bearer ${apiKey}`,
    },
    {
      model,
      temperature,
      messages,
    },
  );
}

async function parseOrRepairTaggedContent(input: {
  apiBase: string;
  apiKey: string;
  model: string;
  combinedContent: string;
}) {
  try {
    return parseTaggedContent(input.combinedContent);
  } catch {
    const repairResponse = await callChatCompletion(input.apiBase, input.apiKey, input.model, 0, [
      {
        role: "system",
        content: `你只负责把输入内容整理为严格格式，不要改写文章，不要解释。
必须输出：
<ARTICLE>
Markdown 正文
</ARTICLE>
<IMAGE_PROMPT>
50字以内中文封面生成提示词
</IMAGE_PROMPT>`,
      },
      {
        role: "user",
        content: input.combinedContent,
      },
    ]);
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

  if (!content) {
    throw new Error(errorMessage);
  }

  return content;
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
