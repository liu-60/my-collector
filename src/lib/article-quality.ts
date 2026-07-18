import { z } from "zod";
import type { ContentOutputFormat } from "./content-skills";
import type { PlatformId } from "./platforms";

export const articleQualityIssueSchema = z.object({
  code: z.enum(["empty", "tag-leakage", "meta-language", "missing-title", "weak-structure"]),
  message: z.string(),
  penalty: z.number().int().positive(),
});

export type ArticleQualityIssue = z.infer<typeof articleQualityIssueSchema>;

export type ArticleQualityReport = {
  score: number;
  issues: ArticleQualityIssue[];
};

export type ArticleQualityInput = {
  platform: PlatformId;
  contentFormat: ContentOutputFormat;
  markdown: string;
};

const QUALITY_THRESHOLD = 80;
const LONG_FORM_PLATFORMS = new Set<PlatformId>(["wechat", "toutiao", "baijiahao", "bilibili"]);
const LONG_FORM_CHARACTER_THRESHOLD = 600;

export { QUALITY_THRESHOLD };

/**
 * Checks only deterministic output-protocol and structural signals. It deliberately does not assess factual accuracy.
 */
export function evaluateArticleQuality(input: ArticleQualityInput): ArticleQualityReport {
  const content = input.markdown.trim();
  const issues: ArticleQualityIssue[] = [];

  if (!content) {
    issues.push(issue("empty", "正文为空", 100));
  } else {
    if (/<\/?(?:ARTICLE|IMAGE_PROMPT)>/i.test(content)) {
      issues.push(issue("tag-leakage", "正文残留输出协议标签", 35));
    }
    if (/作为(?:一个)?\s*AI|作为语言模型/i.test(content)) {
      issues.push(issue("meta-language", "正文出现模型自述", 25));
    }
    if (input.contentFormat === "markdown" && !/^#\s+.+/m.test(content)) {
      issues.push(issue("missing-title", "缺少一级标题", 20));
    }
    if (requiresSections(input, content) && (content.match(/^#{2,3}\s+/gm)?.length || 0) < 2) {
      issues.push(issue("weak-structure", "长文缺少足够的小标题", 25));
    }
  }

  return {
    score: Math.max(0, 100 - issues.reduce((total, current) => total + current.penalty, 0)),
    issues,
  };
}

function requiresSections(input: ArticleQualityInput, content: string) {
  return input.contentFormat === "markdown"
    && LONG_FORM_PLATFORMS.has(input.platform)
    && Array.from(content).length >= LONG_FORM_CHARACTER_THRESHOLD;
}

function issue(code: ArticleQualityIssue["code"], message: string, penalty: number): ArticleQualityIssue {
  return { code, message, penalty };
}
