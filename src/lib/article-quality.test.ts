import assert from "node:assert/strict";
import test from "node:test";
import { evaluateArticleQuality } from "./article-quality";

test("scores protocol leakage and model self-reference below the quality threshold", () => {
  const report = evaluateArticleQuality({
    platform: "wechat",
    contentFormat: "markdown",
    markdown: "<ARTICLE>\n作为 AI，我不能完成这篇文章。\n</ARTICLE>",
  });

  assert.ok(report.score < 80);
  assert.ok(report.issues.some((issue) => issue.code === "tag-leakage"));
  assert.ok(report.issues.some((issue) => issue.code === "meta-language"));
  assert.ok(report.issues.some((issue) => issue.code === "missing-title"));
});

test("does not judge factual accuracy and accepts a structurally complete short article", () => {
  const report = evaluateArticleQuality({
    platform: "wechat",
    contentFormat: "markdown",
    markdown: "# 清晰标题\n\n## 背景\n\n内容。\n\n## 建议\n\n更多内容。",
  });

  assert.equal(report.score, 100);
  assert.deepEqual(report.issues, []);
});
