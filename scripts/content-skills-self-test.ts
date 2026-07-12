import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import dotenv from "dotenv";
import sharp from "sharp";
import { generateArticleWithCompletion, generateArticleWithDeepSeek } from "../src/lib/llm";
import {
  DEFAULT_PLATFORM_PROMPTS,
  composeArticleSystemPrompt,
  getPlatformPromptContext,
  setPlatformPromptLibrary,
} from "../src/lib/prompt";
import type { PlatformId } from "../src/lib/platforms";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local"), quiet: true });

const live = process.argv.includes("--live");
const execFileAsync = promisify(execFile);
const outputRoot = path.resolve(process.cwd(), ".self-test", "content-skills");
const relativeOutputRoot = path.relative(process.cwd(), outputRoot);
if (!relativeOutputRoot || relativeOutputRoot.startsWith("..") || path.isAbsolute(relativeOutputRoot)) {
  throw new Error(`Self-test output must stay inside the workspace: ${outputRoot}`);
}

const samples: Record<"wechat" | "xiaohongshu", {
  completion: string;
  requiredSkill: string;
  forbiddenSkill: string;
  cover: { width: number; height: number; title: string; subtitle: string; background: string; accent: string; subtitleColor: string };
}> = {
  wechat: {
    requiredSkill: "wechat-gzh-compatible-article",
    forbiddenSkill: "xiaohongshu-mobile-note",
    completion: `<ARTICLE>
# 内容生产为什么需要 Skills：提示词之外，真正缺的是可复用能力

同一篇原文发到六个平台，最省事的做法是换一句角色提示词。但这种“换皮改写”很快会遇到天花板：标题像了，语气像了，内容结构、格式边界和质量检查却依然混在一大段提示词里。

真正需要拆开的，不只是平台名称，而是平台能力。

## 提示词解决角色，Skill 解决方法

角色提示词适合定义作者是谁、站在什么立场、用什么语气表达。它会频繁调整，也允许运营人员保留自己的写作偏好。

Skill 处理的是另一类问题：内容应该怎样组织、移动端段落如何控制、哪些格式不能出现、完稿前要检查什么。这些规则具有复用价值，不应该随着每次提示词微调被反复复制。

拆开之后，生成链路变成了清晰的三层：平台角色决定表达方向，内容 Skill 提供稳定工作流，输出协议守住 ARTICLE 与 IMAGE_PROMPT 的机器可读边界。

## 平台独有，不等于随意改写

平台化最容易犯的错误，是为了追求“像”，把来源没有提供的体验、数据和情绪补进去。短期看更热闹，长期却会透支内容可信度。

这次设计把事实忠实放在所有 Skill 之上。Skill 中的例子只能说明格式，不能成为文章事实；润色程度仍由平台配置控制，小红书默认保持在 0.1，尽量保留爆款原文的情绪和写法。

## 可装载，才能真正扩展

一个 Skill 对应一个独立目录和 manifest。新增能力时，系统自动发现目录；提示词页面只展示支持当前平台的选项。用户可以卸载默认 Skill，也可以叠加多个输出格式一致的 Skill。

平台不匹配、重复 ID、路径穿越、入口缺失或输出格式冲突都会在生成前明确失败。扩展能力因此不再依赖“大家记得别配错”，而是由运行时守住边界。

## 最重要的变化，是让质量可以被验证

过去提示词是否生效，只能看模型结果猜测。现在每个平台都可以验证装载了哪个 Skill、是否泄漏了其他平台规则、最终产物是 Markdown 还是纯文本，以及格式修复阶段有没有误改正文。

内容自动化真正可靠的标志，不是一次生成看起来不错，而是规则可组合、产物可检查、失败可解释。Skills 模块做的正是这件事：把隐藏在提示词里的经验，变成可以持续演进的产品能力。
</ARTICLE>
<IMAGE_PROMPT>深蓝科技背景，模块化卡片连接，醒目中文标题“内容 Skills”</IMAGE_PROMPT>`,
    cover: {
      width: 900,
      height: 383,
      title: "内容 Skills",
      subtitle: "把提示词经验变成可复用能力",
      background: "#081a35",
      accent: "#5ae0ff",
      subtitleColor: "#ffffff",
    },
  },
  xiaohongshu: {
    requiredSkill: "xiaohongshu-mobile-note",
    forbiddenSkill: "wechat-gzh-compatible-article",
    completion: `<ARTICLE>
提示词写很长，内容还是不稳定？

「真正的问题」
同一篇原文发到不同平台，只换一句角色提示词，看起来省事，结果往往是内容换了语气，却没有换逻辑。

格式、段落、质量检查全塞在提示词里，改一处就可能影响所有平台。

「这次怎么拆」
角色提示词只管“谁在说、用什么语气说”。

Skill 专门管“内容怎么组织、哪些格式不能用、生成后检查什么”。输出协议再守住正文和图片提示词的边界。

「为什么更稳」
每个平台只能看到适配自己的 Skill。公众号规则不会跑进小红书，小红书的纯文本要求也不会污染其他平台。

默认 Skill 可以卸载，同格式能力可以叠加。平台错配、重复 ID、路径越界和格式冲突会在生成前直接报错。

「最值得带走的一点」
内容自动化不是把提示词越写越长，而是把有效经验拆成可装载、可验证、可持续迭代的能力。
</ARTICLE>
<IMAGE_PROMPT>红白黑高对比竖版知识卡片，模块连接图，标题“提示词不等于能力”</IMAGE_PROMPT>`,
    cover: {
      width: 900,
      height: 1200,
      title: "提示词 ≠ 能力",
      subtitle: "内容自动化要有 Skills",
      background: "#f5eee7",
      accent: "#e63b2e",
      subtitleColor: "#273142",
    },
  },
};

await fs.rm(outputRoot, { recursive: true, force: true });
await fs.mkdir(outputRoot, { recursive: true });

const redisKey = "redisClient";
const previousRedis = Reflect.get(globalThis, redisKey);
const values = new Map<string, string>();
Reflect.set(globalThis, redisKey, {
  isOpen: true,
  get: async (name: string) => values.get(name) ?? null,
  set: async (name: string, value: string) => {
    values.set(name, value);
    return "OK";
  },
  zAdd: async () => 1,
  zCard: async () => 0,
  zRange: async () => [],
  multi: () => ({
    del() { return this; },
    zRem() { return this; },
    exec: async () => [],
  }),
});

try {
  await setPlatformPromptLibrary(structuredClone(DEFAULT_PLATFORM_PROMPTS));
  const results = [];

  for (const platform of ["wechat", "xiaohongshu"] as const satisfies PlatformId[]) {
    const sample = samples[platform];
    const outputDir = path.join(outputRoot, platform);
    const generationInput = {
      sourceMarkdown: `# 平台内容 Skills 设计

内容平台需要把角色提示词、可复用内容工作流和最终输出协议拆开。每个平台只能装载支持自己的 Skill，并允许用户主动卸载默认 Skill，或叠加输出格式一致的多个 Skill。

运行时要拒绝重复 ID、路径穿越、缺失入口、跨平台绑定和输出格式冲突。生成内容必须忠于来源；Skill 示例不能成为新事实。小红书保持原文情绪和表达，润色程度默认 0.1。`,
      platform,
      outputDir,
    } as const;
    const context = await getPlatformPromptContext(platform);
    const systemPrompt = composeArticleSystemPrompt(context.prompt, context.skills);
    const generated = live
      ? await generateArticleWithDeepSeek(generationInput)
      : await generateArticleWithCompletion(generationInput, async (_messages, purpose) => {
        assert.equal(purpose, "文章生成");
        return sample.completion;
      });

    assert.match(systemPrompt, new RegExp(`CONTENT_SKILL id="${sample.requiredSkill}"`));
    assert.doesNotMatch(systemPrompt, new RegExp(sample.forbiddenSkill));
    assert.equal(path.extname(generated.markdownPath), platform === "xiaohongshu" ? ".txt" : ".md");
    const generatedContent = await fs.readFile(generated.markdownPath, "utf8");
    if (platform === "wechat") {
      assert.match(generatedContent, /^#\s+.+/m);
      assert.match(generatedContent, /^##\s+.+/m);
      assert.doesNotMatch(generatedContent, /<html|<body/i);
    } else {
      assert.doesNotMatch(generatedContent, /(?:^|\n)#{1,6}\s|<\/?[a-z][^>]*>|\[[^\]]+\]\([^)]+\)/i);
      const titleLength = Array.from(generatedContent.split(/\r?\n/).find((line) => line.trim()) || "").length;
      assert.ok(titleLength <= 20, `小红书标题超过 20 字：${titleLength}`);
    }

    const coverPath = path.join(outputDir, "cover.png");
    await writeCover(coverPath, sample.cover);
    const publisherDryRun = platform === "wechat" ? await verifyWechatPublisher(outputDir) : undefined;
    const manifestPath = path.join(outputDir, "material-manifest.json");
    await fs.writeFile(manifestPath, JSON.stringify({
      platform,
      generationMode: live ? "live-llm" : "deterministic-fixture",
      skillIds: DEFAULT_PLATFORM_PROMPTS[platform].skillIds,
      contentFormat: generated.contentFormat,
      article: path.basename(generated.markdownPath),
      cover: path.basename(coverPath),
      imagePrompt: generated.imagePrompt,
      htmlUploadCheck: platform === "wechat" ? "not-applicable: markdown output" : undefined,
      publisherDryRun,
    }, null, 2) + "\n", "utf8");
    results.push({ platform, article: generated.markdownPath, cover: coverPath, manifest: manifestPath });
  }

  process.stdout.write(`Skills ${live ? "live LLM " : ""}self-test passed:\n${results.map((result) =>
    `- ${result.platform}: ${result.article}; ${result.cover}`).join("\n")}\n`);
} finally {
  if (previousRedis === undefined) Reflect.deleteProperty(globalThis, redisKey);
  else Reflect.set(globalThis, redisKey, previousRedis);
}

async function verifyWechatPublisher(outputDir: string) {
  const contentFactoryDir = process.env.CONTENT_FACTORY_DIR
    ? path.resolve(process.env.CONTENT_FACTORY_DIR)
    : path.resolve(process.cwd(), "content-factory");
  const publisherScript = path.join(contentFactoryDir, "Ltool", "scripts", "collector-publish.js");
  const { stdout } = await execFileAsync(process.execPath, [
    publisherScript,
    "--dir",
    outputDir,
    "--platform",
    "wechat",
    "--dry-run",
  ], { cwd: process.cwd(), windowsHide: true, timeout: 30_000 });
  const marker = stdout.split(/\r?\n/).find((line) => line.startsWith("COLLECTOR_PUBLISH_RESULT "));
  assert.ok(marker, "公众号发布器 dry-run 未返回结果标记");
  const result = JSON.parse(marker.slice("COLLECTOR_PUBLISH_RESULT ".length)) as { success?: boolean; dryRun?: boolean };
  assert.equal(result.success, true);
  assert.equal(result.dryRun, true);
  return "passed";
}

async function writeCover(outputPath: string, input: {
  width: number;
  height: number;
  title: string;
  subtitle: string;
  background: string;
  accent: string;
  subtitleColor: string;
}) {
  const titleY = Math.round(input.height * 0.48);
  const subtitleY = titleY + Math.max(64, Math.round(input.height * 0.09));
  const svg = `
    <svg width="${input.width}" height="${input.height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="${input.background}"/>
      <circle cx="${Math.round(input.width * 0.84)}" cy="${Math.round(input.height * 0.18)}" r="${Math.round(input.width * 0.18)}" fill="${input.accent}" opacity="0.18"/>
      <rect x="${Math.round(input.width * 0.08)}" y="${Math.round(input.height * 0.12)}" width="${Math.round(input.width * 0.12)}" height="10" rx="5" fill="${input.accent}"/>
      <text x="${Math.round(input.width * 0.08)}" y="${titleY}" fill="${input.accent}" font-size="${Math.round(input.width * 0.09)}" font-weight="800" font-family="Microsoft YaHei, sans-serif">${input.title}</text>
      <text x="${Math.round(input.width * 0.08)}" y="${subtitleY}" fill="${input.subtitleColor}" font-size="${Math.round(input.width * 0.035)}" font-weight="500" font-family="Microsoft YaHei, sans-serif">${input.subtitle}</text>
    </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(outputPath);
}
