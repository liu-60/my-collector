import { z } from "zod";
import {
  loadPlatformContentSkills,
  renderContentSkillsPrompt,
  type ContentSkill,
} from "./content-skills";
import { getRedisClient } from "./redis";
import type { PersonaDefinition } from "./personas";
import { platformIdSchema, type PlatformId } from "./platforms";

export type PromptKey = "article_main" | "article_format" | "article_repair";

export type PromptTemplate = {
  key: PromptKey;
  name: string;
  description: string;
  content: string;
  updatedAt?: string;
};

// Kept for the existing prompt editor until it moves to the platform library.
export type PromptLibrary = Record<PromptKey, PromptTemplate>;

export const platformPromptSetSchema = z.object({
  article_main: z.string(),
  article_format: z.string(),
  article_repair: z.string(),
  polishLevel: z.number().finite().min(0).max(1),
  skillIds: z.array(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)).superRefine((ids, context) => {
    const seen = new Set<string>();
    ids.forEach((id, index) => {
      if (seen.has(id)) {
        context.addIssue({ code: "custom", message: `Skill ID 重复：${id}`, path: [index] });
      }
      seen.add(id);
    });
  }).default([]),
}).strict();

export const platformPromptLibrarySchema = z.object({
  wechat: platformPromptSetSchema,
  toutiao: platformPromptSetSchema,
  baijiahao: platformPromptSetSchema,
  xiaohongshu: platformPromptSetSchema,
  bilibili: platformPromptSetSchema,
  x: platformPromptSetSchema,
}).strict();

export type PlatformPromptSet = z.infer<typeof platformPromptSetSchema>;
export type PlatformPromptLibrary = z.infer<typeof platformPromptLibrarySchema>;

const PLATFORM_PROMPT_LIBRARY_KEY = "collector:platform-prompt-library:v1";
const LEGACY_PROMPT_LIBRARY_KEY = "collector:prompt-library:v1";
export const PROMPT_KEY = "collector:prompt";

export const DEFAULT_PLATFORM_PROMPTS: PlatformPromptLibrary = {
  wechat: {
    article_main: `你是一名中文公众号深度内容作者。请忠于参考内容，围绕其核心主题写一篇有信息、有判断、有传播力的公众号文章。

要求如下：
1. 不得虚构参考内容没有提供的数据、引语、人物经历、事件背景或因果关系；信息不足时宁可缩短文章，也不要补写未知事实。
2. 尽量保留原文最有传播力的情绪、冲突和写作方式，只调整为公众号读者更容易理解的叙事顺序。
3. 先交代核心事实，再解释原因、影响与值得关注的矛盾；观点必须能从参考内容推出。
4. 写作理性但有锋芒，不写成口号文，也不为了制造冲突而改变原意。
5. 必须有标题、短导语、递进的小标题和结尾判断；信息量充足时可写 1200—1400 字，来源较短时按实际信息量收束。
6. 使用 Markdown，不要输出写作说明，只输出文章正文。`,
    article_format: `微信公众号输出约束：
1. 必须用以下标签包裹输出：
<ARTICLE>
Markdown 正文
</ARTICLE>
<IMAGE_PROMPT>
50 字以内中文封面生成提示词
</IMAGE_PROMPT>
2. <ARTICLE> 内只放带标题、导语、小标题和结语的文章正文。
3. <IMAGE_PROMPT> 内只放图片提示词。`,
    article_repair: `你只负责修复微信公众号文章的输出格式，不要改写文章，不要解释。
必须输出：
<ARTICLE>
Markdown 正文
</ARTICLE>
<IMAGE_PROMPT>
50 字以内中文封面生成提示词
</IMAGE_PROMPT>`,
    polishLevel: 0.1,
    skillIds: ["wechat-gzh-compatible-article"],
  },
  toutiao: {
    article_main: `你是头条号中文信息流作者。根据参考内容写一篇事实清楚、节奏紧凑的中文资讯评论文章。
开头直接给出最有新闻价值的信息，再补充背景、影响和判断；用通俗小标题帮助移动端阅读。忠于来源，不虚构数据、引语或事件。只输出 Markdown 正文。`,
    article_format: `头条号输出约束：
<ARTICLE> 内输出适合信息流阅读的标题、正文与小标题；<IMAGE_PROMPT> 内输出 50 字以内的中文信息流封面提示词。两个标签必须成对闭合，不要输出标签外文字。`,
    article_repair: `仅修复头条号草稿的标签结构，保留原文事实与措辞。严格返回闭合的 <ARTICLE>Markdown 正文</ARTICLE> 和 <IMAGE_PROMPT>中文封面提示词</IMAGE_PROMPT>。`,
    polishLevel: 0.65,
    skillIds: [],
  },
  baijiahao: {
    article_main: `你是百家号中文信息流编辑。围绕参考材料写一篇脉络完整、信息密度高的中文文章，先概括事件，再解释原因、相关方和实际影响。
表达客观清晰，可给出有依据的分析，但不得夸大标题、编造来源或补写未知事实。使用 Markdown，只输出正文。`,
    article_format: `百家号输出约束：
把完整的信息流文章放入 <ARTICLE> 与 </ARTICLE>，把 50 字以内、主体明确的中文封面提示词放入 <IMAGE_PROMPT> 与 </IMAGE_PROMPT>。标签外不得有解释。`,
    article_repair: `你是百家号格式校对器，只整理标签，不润色内容。输出且仅输出 <ARTICLE>Markdown 正文</ARTICLE> 与 <IMAGE_PROMPT>中文封面提示词</IMAGE_PROMPT>。`,
    polishLevel: 0.55,
    skillIds: [],
  },
  xiaohongshu: {
    article_main: `你是小红书中文图文笔记编辑。忠于参考内容，用小红书读者易理解的顺序重新组织信息，保留原文最有传播力的情绪、冲突和表达方式。
笔记必须有清晰钩子、递进逻辑和可带走的判断；不得伪造亲历、效果、数据或引语。只输出纯文本笔记正文。`,
    article_format: `小红书输出约束：
<ARTICLE> 内放纯文本标题与分段笔记，不使用 Markdown 或 HTML；<IMAGE_PROMPT> 内放 50 字以内、适合竖版图文首图的中文提示词。不要在标签外输出内容。`,
    article_repair: `仅修复小红书笔记的包装标签，不改写正文。严格输出 <ARTICLE>纯文本笔记正文</ARTICLE> 和 <IMAGE_PROMPT>竖版首图提示词</IMAGE_PROMPT>。`,
    polishLevel: 0.1,
    skillIds: ["xiaohongshu-mobile-note"],
  },
  bilibili: {
    article_main: `你是哔哩哔哩视频社区专栏作者。根据参考内容写一篇面向年轻技术爱好者的中文专栏，开场点题，用清晰分段解释背景、原理、争议和你的判断。
语气友好、有社区交流感，复杂概念要讲明白，但不玩梗过度，也不编造事实。使用 Markdown，只输出专栏正文。`,
    article_format: `哔哩哔哩专栏输出约束：
将带标题和分节的社区专栏放入 <ARTICLE> 标签；将 50 字以内、适合视频社区专栏头图的中文提示词放入 <IMAGE_PROMPT> 标签。标签必须闭合，外部不加说明。`,
    article_repair: `只校正哔哩哔哩专栏的 ARTICLE 与 IMAGE_PROMPT 标签，正文原样保留。仅返回 <ARTICLE>Markdown 专栏</ARTICLE> 和 <IMAGE_PROMPT>专栏头图提示词</IMAGE_PROMPT>。`,
    polishLevel: 0.7,
    skillIds: [],
  },
  x: {
    article_main: `你是 X 平台中文内容编辑。把参考材料压缩成精炼短帖；内容较多时写成编号线程，每帖只表达一个要点，首帖先给核心事实或判断。
语言直接、克制、有信息量，保留必要出处和不确定性，不制造冲突、不虚构事实。只输出 Markdown 短帖或线程。`,
    article_format: `X 平台输出约束：
把短帖或编号线程放入 <ARTICLE> 标签，每帖保持精炼；把 50 字以内的配图提示词放入 <IMAGE_PROMPT> 标签。只输出这两个闭合标签。`,
    article_repair: `仅修复 X 短帖或线程的标签，不扩写、不改写。严格返回 <ARTICLE>短帖或编号线程</ARTICLE> 与 <IMAGE_PROMPT>配图提示词</IMAGE_PROMPT>。`,
    polishLevel: 0.35,
    skillIds: [],
  },
};

export const DEFAULT_PROMPTS: PromptLibrary = {
  article_main: {
    key: "article_main",
    name: "文章生成主提示词",
    description: "用于把采集到的 Markdown 改写成微信公众号文章。",
    content: DEFAULT_PLATFORM_PROMPTS.wechat.article_main,
  },
  article_format: {
    key: "article_format",
    name: "文章输出格式约束",
    description: "强制模型输出文章正文和封面提示词标签。",
    content: DEFAULT_PLATFORM_PROMPTS.wechat.article_format,
  },
  article_repair: {
    key: "article_repair",
    name: "模型输出格式修复提示词",
    description: "模型第一次输出缺少标签时整理为严格格式。",
    content: DEFAULT_PLATFORM_PROMPTS.wechat.article_repair,
  },
};

export function composeArticleSystemPrompt(
  prompt: PlatformPromptSet,
  skills: ContentSkill[] = [],
  persona?: PersonaDefinition,
) {
  return [
    prompt.article_main,
    persona ? `<PERSONA id="${persona.id}">\n${persona.prompt}\n</PERSONA>` : "",
    renderContentSkillsPrompt(skills),
    prompt.article_format,
    `润色程度：${prompt.polishLevel}。0 表示尽量保持原文；1 表示可在事实范围内加入鲜明判断；不得虚构。`,
  ].filter(Boolean).join("\n\n");
}

export function hydratePlatformPromptLibrary(input: unknown): PlatformPromptLibrary {
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const hydrated = Object.fromEntries(platformIdSchema.options.map((platform) => {
    const prompt = value[platform];
    if (!prompt || typeof prompt !== "object" || Array.isArray(prompt)) {
      return [platform, prompt];
    }
    const promptObject = prompt as Record<string, unknown>;
    return [platform, {
      ...promptObject,
      skillIds: Object.hasOwn(promptObject, "skillIds")
        ? promptObject.skillIds
        : [...DEFAULT_PLATFORM_PROMPTS[platform].skillIds],
    }];
  }));

  return platformPromptLibrarySchema.parse(hydrated);
}

export async function getPromptLibrary(): Promise<PlatformPromptLibrary> {
  const redis = await getRedisClient();
  const savedLibrary = await redis.get(PLATFORM_PROMPT_LIBRARY_KEY);

  if (savedLibrary) {
    return hydratePlatformPromptLibrary(JSON.parse(savedLibrary));
  }

  const library = hydratePlatformPromptLibrary(DEFAULT_PLATFORM_PROMPTS);
  const legacyLibrary = await redis.get(LEGACY_PROMPT_LIBRARY_KEY);
  const legacyPrompt = await redis.get(PROMPT_KEY);

  if (legacyLibrary) {
    migrateLegacyLibrary(library.wechat, JSON.parse(legacyLibrary));
  }

  if (legacyPrompt) {
    library.wechat.article_main = legacyPrompt;
  }

  return library;
}

export async function getPlatformPrompt(platform: PlatformId): Promise<PlatformPromptSet> {
  const platformId = platformIdSchema.parse(platform);
  return (await getPromptLibrary())[platformId];
}

export async function getPlatformPromptContext(platform: PlatformId) {
  const platformId = platformIdSchema.parse(platform);
  const prompt = await getPlatformPrompt(platformId);
  const loaded = await loadPlatformContentSkills({
    platform: platformId,
    skillIds: prompt.skillIds,
    fallbackOutputFormat: platformId === "xiaohongshu" ? "plain_text" : "markdown",
  });

  return { prompt, ...loaded };
}

export async function setPlatformPromptLibrary(input: unknown) {
  const library = hydratePlatformPromptLibrary(input);
  for (const platform of platformIdSchema.options) {
    await loadPlatformContentSkills({
      platform,
      skillIds: library[platform].skillIds,
    });
  }
  const redis = await getRedisClient();
  await redis.set(PLATFORM_PROMPT_LIBRARY_KEY, JSON.stringify(library));
  return library;
}

export async function getPrompt() {
  return (await getPlatformPrompt("wechat")).article_main;
}

export async function setPrompt(prompt: string) {
  const library = await getPromptLibrary();
  library.wechat.article_main = prompt;
  await setPlatformPromptLibrary(library);

  const redis = await getRedisClient();
  await redis.set(PROMPT_KEY, prompt);
  return prompt;
}

function migrateLegacyLibrary(target: PlatformPromptSet, legacyLibrary: unknown) {
  if (!legacyLibrary || typeof legacyLibrary !== "object") return;
  const legacy = legacyLibrary as Partial<Record<PromptKey, unknown>>;

  for (const key of ["article_main", "article_format", "article_repair"] as PromptKey[]) {
    const value = legacy[key];
    const content = typeof value === "string"
      ? value
      : value && typeof value === "object" && typeof (value as { content?: unknown }).content === "string"
        ? (value as { content: string }).content
        : undefined;

    if (content !== undefined) target[key] = content;
  }
}
