import { getRedisClient } from "./redis";

export const PROMPT_KEY = "collector:prompt";

export const DEFAULT_PROMPT = `基于参考内容

你是一名中文公众号科技评论作者，请围绕【{文章主题}】写一篇 1300 字左右的公众号文章。

要求如下：

1. 文章立场：站中国科技产业和中国开发者立场。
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
7. 字数：1200-1400 字。
8. 不要输出写作说明，只输出文章正文。`;

export async function getPrompt() {
  const redis = await getRedisClient();
  const prompt = await redis.get(PROMPT_KEY);
  return prompt ?? DEFAULT_PROMPT;
}

export async function setPrompt(prompt: string) {
  const redis = await getRedisClient();
  await redis.set(PROMPT_KEY, prompt);
}
