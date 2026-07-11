import assert from "node:assert/strict";
import test from "node:test";
import { generatePlatformTitlesWithCompletion, parsePlatformTitles } from "./llm";

test("platform titles enforce short and WeChat length bands", () => {
  const result = parsePlatformTitles(JSON.stringify({
    shortTitle: "短".repeat(25),
    wechatTitle: "微".repeat(26),
  }));
  assert.equal(Array.from(result.shortTitle).length, 25);
  assert.equal(Array.from(result.wechatTitle).length, 26);
  assert.throws(
    () => parsePlatformTitles(JSON.stringify({ shortTitle: "短".repeat(26), wechatTitle: "微".repeat(25) })),
    /短标题应为 8-25 字.*微信标题应为 26-35 字/,
  );
});

test("invalid title output is sent back to the LLM for regeneration", async () => {
  const prompts: string[] = [];
  const result = await generatePlatformTitlesWithCompletion(
    { articleTitle: "原始标题", articleMarkdown: "# 原始标题\n\n正文" },
    async (messages, attempt) => {
      prompts.push(messages[0].content);
      return attempt === 1
        ? JSON.stringify({ shortTitle: "太短", wechatTitle: "也太短" })
        : JSON.stringify({ shortTitle: "自动发布标题测试", wechatTitle: "微信公众号自动发布标题生成方案确保语义完整可靠并降低失败概率" });
    },
  );
  assert.equal(result.shortTitle, "自动发布标题测试");
  assert.match(prompts[1], /上一次输出不合规/);
});

test("transient title LLM request failures are retried", async () => {
  let attempts = 0;
  const result = await generatePlatformTitlesWithCompletion(
    { articleTitle: "原始标题", articleMarkdown: "# 原始标题\n\n正文" },
    async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("LLM request timed out");
      return JSON.stringify({
        shortTitle: "自动发布标题测试",
        wechatTitle: "微信公众号自动发布标题生成方案确保语义完整可靠并降低失败概率",
      });
    },
  );

  assert.equal(attempts, 2);
  assert.equal(result.shortTitle, "自动发布标题测试");
});
