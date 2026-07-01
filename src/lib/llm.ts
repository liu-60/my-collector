import fs from "node:fs/promises";
import path from "node:path";
import { safeFileName } from "./paths";
import { systemPostJson } from "./system-http";

const DEFAULT_MODEL = "DeepSeek-V4";

type ChatCompletionResponse = {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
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
  const apiBase = requiredEnv("DEEPSEEK_API_BASE_URL").replace(/\/$/, "");
  const apiKey = requiredEnv("DEEPSEEK_API_KEY");
  const model = process.env.DEEPSEEK_MODEL || DEFAULT_MODEL;
  await fs.mkdir(input.newDir, { recursive: true });

  const articleResponse = await systemPostJson<ChatCompletionResponse>(
    `${apiBase}/chat/completions`,
    {
      Authorization: `Bearer ${apiKey}`,
    },
    {
      model,
      temperature: 0.7,
      messages: [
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
      ],
    },
  );

  const combinedContent = extractContent(articleResponse, "文章生成失败：模型没有返回正文。");
  const markdown = extractTaggedContent(combinedContent, "ARTICLE");
  const title = extractTitle(markdown);
  const markdownPath = path.join(input.newDir, `${safeFileName(title)}.md`);
  await fs.writeFile(markdownPath, markdown.trim() + "\n", "utf8");
  const imagePrompt = extractTaggedContent(combinedContent, "IMAGE_PROMPT").replace(/\s+/g, " ").trim().slice(0, 50);

  return {
    title,
    markdown,
    markdownPath,
    imagePrompt,
  } satisfies GeneratedArticle;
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

function requiredEnv(name: string) {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} is required.`);
  }

  return value;
}
