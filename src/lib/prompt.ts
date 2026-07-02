import { getRedisClient } from "./redis";

export type PromptKey = "article_main" | "article_format" | "article_repair";

export type PromptTemplate = {
  key: PromptKey;
  name: string;
  description: string;
  content: string;
  updatedAt?: string;
};

export type PromptLibrary = Record<PromptKey, PromptTemplate>;

const PROMPT_LIBRARY_KEY = "collector:prompt-library:v1";
export const PROMPT_KEY = "collector:prompt";

export const DEFAULT_PROMPTS: PromptLibrary = {
  article_main: {
    key: "article_main",
    name: "文章生成主提示词",
    description: "用于把采集到的 Markdown 改写成公众号文章的主要角色、立场、结构和风格要求。",
    content: `基于参考内容
你是一名中文公众号科技评论作者，请围绕文章主题写一篇 1200-1400 字左右的公众号文章。

要求如下：
1. 文章立场：站在中国科技产业和中国开发者立场。
2. 文章观点：要体现冲突感，指出事件背后的中美 AI 竞争、技术信任、平台规则和话语权问题。
3. 写作风格：理性但有锋芒，不写成口号文，要有分析、有判断、有传播感。
4. 文章结构：必须有标题、导语、多个分段小标题和结尾总结。
5. 内容重点：
   - 先交代事件背景；
   - 再分析表面原因和深层矛盾；
   - 强调中国开发者为什么会敏感；
   - 指出国外 AI 平台掌握规则解释权的问题；
   - 最后落到中国 AI 自主能力、工具链、模型生态和开发者信任体系建设。
6. 输出格式：Markdown。
7. 不要输出写作说明，只输出文章正文。`,
  },
  article_format: {
    key: "article_format",
    name: "文章输出格式约束",
    description: "追加到主提示词后，强制模型输出文章正文和封面提示词标签。",
    content: `额外输出约束：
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
  article_repair: {
    key: "article_repair",
    name: "模型输出格式修复提示词",
    description: "当模型第一次输出缺少标签时，用于把原始输出整理成严格标签格式。",
    content: `你只负责把输入内容整理为严格格式，不要改写文章，不要解释。
必须输出：
<ARTICLE>
Markdown 正文
</ARTICLE>
<IMAGE_PROMPT>
50 字以内中文封面生成提示词
</IMAGE_PROMPT>`,
  },
};

export async function getPromptLibrary(): Promise<PromptLibrary> {
  const redis = await getRedisClient();
  const savedLibrary = await redis.get(PROMPT_LIBRARY_KEY);
  const legacyPrompt = await redis.get(PROMPT_KEY);
  const parsed = savedLibrary ? JSON.parse(savedLibrary) as Partial<PromptLibrary> : {};
  const library = mergePromptLibrary(parsed);

  if (legacyPrompt && !savedLibrary) {
    library.article_main = {
      ...library.article_main,
      content: legacyPrompt,
    };
  }

  return library;
}

export async function setPromptLibrary(input: Partial<Record<PromptKey, string>>) {
  const current = await getPromptLibrary();
  const updatedAt = new Date().toISOString();
  const next = { ...current };

  for (const key of Object.keys(input) as PromptKey[]) {
    const content = input[key];

    if (typeof content === "string") {
      next[key] = {
        ...next[key],
        content,
        updatedAt,
      };
    }
  }

  const redis = await getRedisClient();
  await redis.set(PROMPT_LIBRARY_KEY, JSON.stringify(next));
  await redis.set(PROMPT_KEY, next.article_main.content);
  return next;
}

export async function getPrompt() {
  return (await getPromptLibrary()).article_main.content;
}

export async function setPrompt(prompt: string) {
  const library = await setPromptLibrary({ article_main: prompt });
  return library.article_main.content;
}

function mergePromptLibrary(saved: Partial<PromptLibrary>): PromptLibrary {
  return {
    article_main: { ...DEFAULT_PROMPTS.article_main, ...saved.article_main },
    article_format: { ...DEFAULT_PROMPTS.article_format, ...saved.article_format },
    article_repair: { ...DEFAULT_PROMPTS.article_repair, ...saved.article_repair },
  };
}
