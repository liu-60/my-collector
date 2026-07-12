# 平台独立提示词与产物目录 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (- [ ]) syntax for tracking.

**Goal:** 为六个发布平台提供完全隔离的提示词、0 到 1 润色程度和独立产物目录，并让发布严格使用目标平台产物。

**Architecture:** 新增唯一平台注册表，集中平台 ID、名称、启用顺序和录入适配器状态。任务保留一次 old/ 采集，但在 platformArtifacts 保存每个平台 platforms/{platform}/ 下的文章、封面与状态；生成和发布都按平台读取该记录。旧 newDir 只作历史任务兼容。

**Tech Stack:** Next.js 16、TypeScript 5、Zod 4、Redis 6、Node node:test、Ant Design 6。

## Global Constraints

- 仅支持 wechat、toutiao、baijiahao、xiaohongshu、bilibili、x 六个平台 ID。
- 平台提示词完全隔离；任何平台不得读取、拼接或回退其他平台的提示词。
- polishLevel 是位于闭区间 [0, 1] 的有限数字；0 保持内容，1 可加入基于事实的鲜明判断，禁止虚构。
- 采集仅写入 {编号}/old/ 一次；新任务仅写入 {编号}/platforms/{platform}/，不得写入旧 new/。
- 微信必须最后发布；qr-ready 仅是中间状态，最终成功仍须 confirmed 证据。
- 小红书、哔哩哔哩、X 可以配置和生成；录入适配器未接入时发布必须以“录入脚本尚未接入”失败，绝不返回成功链接。
- 生成和发布均为 best-effort：记录单个平台失败后仍必须尝试其余已启用平台，最终统一汇总失败；失败的 X 不得阻止最后执行的微信。
- 微信平台产物的 qr-ready 是中间状态；只有二维码消失后出现可见成功证据或文章 URL 时才可写入 confirmed。
- 不迁移、删除或重写历史 new/；历史任务继续使用 newDir。
- 业务代码必须按测试先行实施，每项提交使用中文 Git 日志。

---

## 文件结构

- 新建 src/lib/platforms.ts：平台 ID、展示名、适配器可用性、微信末尾排序。
- 修改 src/lib/paths.ts、src/lib/types.ts：平台目录函数与 platformArtifacts schema。
- 修改 src/lib/prompt.ts、src/lib/llm.ts：嵌套平台提示词、润色约束和平台专属 LLM 调用。
- 修改 src/lib/automation-runner.ts、src/lib/publication.ts：一次采集、多平台生成和封面回退。
- 修改 src/lib/publisher.ts、src/lib/publish-service.ts、src/lib/platform-publishing.ts、src/lib/publish-title-repair.ts：按平台目录发布。
- 修改 src/lib/app-config.ts、src/components/settings-client.tsx、src/components/prompts-client.tsx、src/components/dashboard-client.tsx：六平台设置、编辑与展示。
- 扩展相邻 *.test.ts，测试不依赖真实 Redis、LLM 或浏览器。

### Task 1: 平台注册表、路径和任务模型

**Files:**
- Create: src/lib/platforms.ts, src/lib/platforms.test.ts, src/lib/types.test.ts
- Modify: src/lib/paths.ts, src/lib/types.ts

**Interfaces:**
- Produces: PlatformId、platformDefinitions、orderPublishPlatforms、isPlatformAdapterAvailable、platformDir。
- Produces: PlatformArtifact，包含 dir、markdownPath、imagePrompt、coverImagePath、title、generationStatus、publishStatus、errorMessage。
- Consumed by: 提示词、自动化、发布、配置与 UI。

- [ ] **Step 1: 写失败测试**

~~~ts
test("orders WeChat last and marks future adapters unavailable", () => {
  assert.deepEqual(orderPublishPlatforms(["wechat", "x", "wechat", "bilibili"]), ["x", "bilibili", "wechat"]);
  assert.equal(isPlatformAdapterAvailable("xiaohongshu"), false);
});

test("creates an isolated platform artifact directory", () => {
  assert.equal(platformDir(42, "x"), path.join(mainDocRoot, "42", "platforms", "x"));
});
~~~

- [ ] **Step 2: 确认测试失败**

Run: npm test -- src/lib/platforms.test.ts

Expected: FAIL，Cannot find module './platforms'。

- [ ] **Step 3: 最小实现**

~~~ts
export const platformDefinitions = [
  { id: "wechat", label: "微信公众号", adapterAvailable: true },
  { id: "toutiao", label: "头条号", adapterAvailable: true },
  { id: "baijiahao", label: "百家号", adapterAvailable: true },
  { id: "xiaohongshu", label: "小红书", adapterAvailable: false },
  { id: "bilibili", label: "哔哩哔哩", adapterAvailable: false },
  { id: "x", label: "X（推特）", adapterAvailable: false },
] as const;
export const platformIdSchema = z.enum(["wechat", "toutiao", "baijiahao", "xiaohongshu", "bilibili", "x"]);
export type PlatformId = z.infer<typeof platformIdSchema>;

export function platformDir(number: number, platform: PlatformId) {
  return path.join(itemRoot(number), "platforms", platform);
}
~~~

在 collectorItemSchema 增加：

~~~ts
platformArtifacts: z.partialRecord(platformIdSchema, z.object({
  dir: z.string(), markdownPath: z.string().default(""), imagePrompt: z.string().default(""),
  coverImagePath: z.string().default(""), title: z.string().default(""),
  generationStatus: z.enum(["pending", "generated", "failed"]).default("pending"),
  publishStatus: z.string().default("not_started"),
  errorMessage: z.string().default(""),
})).default({}),
~~~

保留 newDir 和所有旧字段。

- [ ] **Step 4: 补历史兼容测试并转绿**

~~~ts
test("legacy item defaults platform artifacts without changing newDir", () => {
  const item = collectorItemSchema.parse(legacyItem);
  assert.deepEqual(item.platformArtifacts, {});
  assert.equal(item.newDir, "C:/legacy/new");
});

test("rejects an artifact whose platform key is unknown", () => {
  assert.throws(() => collectorItemSchema.parse({
    ...legacyItem,
    platformArtifacts: { unknown: { dir: "C:/unknown", generationStatus: "pending", publishStatus: "not_started" } },
  }));
});
~~~

Run: npm test -- src/lib/platforms.test.ts src/lib/types.test.ts

Expected: PASS。

- [ ] **Step 5: 提交**

~~~bash
git add src/lib/platforms.ts src/lib/platforms.test.ts src/lib/paths.ts src/lib/types.ts src/lib/types.test.ts
git commit -m "feat: 建立平台注册表和独立产物模型"
~~~

### Task 2: 独立提示词与润色程度

**Files:**
- Create: src/lib/prompt.test.ts
- Modify: src/lib/prompt.ts, src/lib/llm.ts, src/lib/llm.test.ts
- Modify: src/app/api/prompts/route.ts, src/app/api/prompt/route.ts

**Interfaces:**
- Produces: PlatformPromptSet、PlatformPromptLibrary、getPlatformPrompt(platform)、setPlatformPromptLibrary(input)、composeArticleSystemPrompt(set)。
- Compatibility: getPrompt() 与 /api/prompt 继续映射微信 article_main；旧 collector:prompt-library:v1 仅迁移到微信。

- [ ] **Step 1: 写失败测试**

~~~ts
test("uses only the requested platform prompt set", () => {
  const system = composeArticleSystemPrompt({
    article_main: "X 专属主提示词", article_format: "X 格式", article_repair: "X 修复", polishLevel: 0.75,
  });
  assert.match(system, /X 专属主提示词/);
  assert.doesNotMatch(system, /微信公众号/);
  assert.match(system, /润色程度：0.75/);
});

test("rejects polish levels outside the closed interval", () => {
  assert.throws(() => platformPromptSetSchema.parse({ ...validPromptSet, polishLevel: 1.01 }));
});
~~~

- [ ] **Step 2: 确认失败**

Run: npm test -- src/lib/prompt.test.ts src/lib/llm.test.ts

Expected: FAIL，composeArticleSystemPrompt 或 platformPromptSetSchema 未导出。

- [ ] **Step 3: 实现嵌套库与平台 LLM 输入**

~~~ts
export const platformPromptSetSchema = z.object({
  article_main: z.string(), article_format: z.string(), article_repair: z.string(),
  polishLevel: z.number().finite().min(0).max(1),
});

export function composeArticleSystemPrompt(prompt: PlatformPromptSet) {
  return [prompt.article_main, prompt.article_format,
    "润色程度：" + prompt.polishLevel + "。0 表示尽量保持原文；1 表示可在事实范围内加入鲜明判断；不得虚构。",
  ].join("\n\n");
}
~~~

getPromptLibrary 改读 collector:platform-prompt-library:v1；新 key 缺失时为六平台创建完整默认值，只把旧 v1 和单提示词覆盖微信。setPlatformPromptLibrary 必须以 Zod 校验完整对象。generateArticleWithDeepSeek 输入改为 sourceMarkdown、platform、outputDir，内部只取 getPlatformPrompt(platform)；删除可传任意全局 prompt 的参数，修复请求只用同一平台 article_repair。

DEFAULT_PLATFORM_PROMPTS 必须提供六套不同的初始 article_main 内容，不能把当前“公众号文章”模板复制给其他平台：微信保持现有公众号结构；头条号和百家号使用中文信息流文章；小红书要求生活化笔记与话题标签；哔哩哔哩要求视频社区专栏口吻；X 要求精炼短帖/线程。每套格式和修复提示词也单独创建。新增测试断言默认 x 的主提示词不含“微信公众号”。

为真实调用路径增加可注入 completion 的 generateArticleWithCompletion 测试入口：以 X 和微信各一套显著不同的提示词运行一次正常标签输出、一次触发标签修复的输出，断言两次 system message 都只含 X 的 main/format/repair 与 X 的 polishLevel，且不含微信文本。

- [ ] **Step 4: 转绿**

Run: npm test -- src/lib/prompt.test.ts src/lib/llm.test.ts

Expected: PASS，且不触发网络请求。

- [ ] **Step 5: 提交**

~~~bash
git add src/lib/prompt.ts src/lib/prompt.test.ts src/lib/llm.ts src/lib/llm.test.ts src/app/api/prompts/route.ts src/app/api/prompt/route.ts
git commit -m "feat: 支持平台独立提示词和润色程度"
~~~

### Task 3: 一次采集和多平台独立产物

**Files:**
- Create: src/lib/publication.test.ts
- Modify: src/lib/automation-runner.ts, src/lib/publication.ts, src/lib/cover-image.test.ts

**Interfaces:**
- Consumes: platformDir、PlatformArtifact、getAppConfig().publishPlatforms、generateArticleWithDeepSeek。
- Produces: 每个启用平台一条 platformArtifacts 记录；hasPublishReadyAssets(dir) 和 hasPublishReadyPlatformArtifacts(item, platforms)。
- Preserves: 一次 captureUrlToOld 与 Sharp 验证的最大采集图回退。

- [ ] **Step 1: 写失败测试**

~~~ts
test("requires each enabled platform to have its own article and cover", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-platform-assets-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const wechat = path.join(root, "wechat");
  const toutiao = path.join(root, "toutiao");
  await writeAssets(wechat);
  await fs.mkdir(toutiao);
  assert.equal(await hasPublishReadyPlatformArtifacts(itemWith(wechat, toutiao), ["wechat", "toutiao"]), false);
  await writeAssets(toutiao);
  assert.equal(await hasPublishReadyPlatformArtifacts(itemWith(wechat, toutiao), ["wechat", "toutiao"]), true);
});
~~~

- [ ] **Step 2: 确认失败**

Run: npm test -- src/lib/publication.test.ts src/lib/cover-image.test.ts

Expected: FAIL，hasPublishReadyPlatformArtifacts 未导出。

- [ ] **Step 3: 实现生成循环**

processAutomationItem 只调用一次 captureUrlToOld。随后按 appConfig.publishPlatforms 依次：
1. 创建 platformDir(item.number, platform)；
2. 调用 generateArticleWithDeepSeek({ sourceMarkdown, platform, outputDir })；
3. 调用既有 generateImageWithCollectedFallback，并把 outputDir 设为该平台目录；
4. 持久化下列结构。

~~~ts
platformArtifacts: {
  ...updated.platformArtifacts,
  [platform]: {
    dir: outputDir, markdownPath: generated.markdownPath, imagePrompt: generated.imagePrompt,
    coverImagePath, title: generated.title, generationStatus: "generated",
    publishStatus: "not_started", errorMessage: "",
  },
}
~~~

每个平台先保存 generationStatus: "pending"；生成失败保存 generationStatus: "failed" 和错误后继续下一个平台。循环结束后若存在失败项，统一把任务标记为 failed，禁止自动发布，但必须保留其它平台已生成的产物。新任务 artifactUrl 指向编号根目录，且不得填充 newDir、newMarkdownPath、generatedImagePath。自测逐平台断言 collected-cover 文件，并保留最大图片大小断言。

新增测试使第一个平台生成器抛错、第二个平台成功，断言第二个平台目录仍写入，任务最终为 failed 且失败记录只属于第一个平台。

- [ ] **Step 4: 实现就绪检查**

~~~ts
export async function hasPublishReadyAssets(dir: string) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries.some((entry) => entry.isFile() && entry.name.endsWith(".md"))
    && entries.some((entry) => entry.isFile() && /\.(png|jpe?g|webp|gif)$/i.test(entry.name));
}

export async function hasPublishReadyPlatformArtifacts(item: CollectorItem, platforms: PlatformId[]) {
  const checks = await Promise.all(platforms.map((platform) => {
    const artifact = item.platformArtifacts[platform];
    return artifact?.generationStatus === "generated" && hasPublishReadyAssets(artifact.dir);
  }));
  return checks.every(Boolean);
}
~~~

- [ ] **Step 5: 转绿并提交**

Run: npm test -- src/lib/publication.test.ts src/lib/cover-image.test.ts

Expected: PASS。

~~~bash
git add src/lib/automation-runner.ts src/lib/publication.ts src/lib/publication.test.ts src/lib/cover-image.test.ts
git commit -m "feat: 按平台生成独立文章和封面产物"
~~~

### Task 4: 按平台发布和未接入适配器失败

**Files:**
- Create: src/lib/platform-publishing.test.ts
- Modify: src/lib/publisher.ts, src/lib/publisher.test.ts, src/lib/publish-service.ts
- Modify: src/lib/platform-publishing.ts, src/lib/publish-title-repair.ts
- Modify: src/app/api/items/[id]/publish/route.ts

**Interfaces:**
- Produces: resolvePublishDir(item, platform)；publishWithContentFactoryPlatform(dir, platform) 只发布一个目标目录。
- Compatibility: platformArtifacts 为空时 resolvePublishDir 返回历史 item.newDir。

- [ ] **Step 1: 写失败测试**

~~~ts
test("future platform fails before the external publisher is spawned", async () => {
  await assert.rejects(
    publishWithContentFactoryPlatform("C:/item/platforms/x", "x"),
    /录入脚本尚未接入：x/,
  );
});

test("new records publish each platform from its own artifact directory", () => {
  assert.equal(resolvePublishDir(itemWithArtifacts, "toutiao"), "C:/item/platforms/toutiao");
  assert.equal(resolvePublishDir(legacyItem, "wechat"), "C:/item/new");
});

test("an unavailable X adapter does not prevent the final WeChat attempt", async () => {
  const item = collectorItemSchema.parse({
    ...legacyItem,
    platformArtifacts: {
      x: { dir: "C:/item/platforms/x", generationStatus: "generated", publishStatus: "not_started" },
      wechat: { dir: "C:/item/platforms/wechat", generationStatus: "generated", publishStatus: "not_started" },
    },
  });
  const calls: string[] = [];
  const result = await publishPlatformArtifacts(item, ["x", "wechat"], async (_dir, platform) => {
    calls.push(platform);
    if (platform === "x") throw new Error("录入脚本尚未接入：x");
    return { success: true, platform: "wechat", postUrl: "https://mp.weixin.qq.com/s/example", publishStatus: "confirmed" };
  });
  assert.deepEqual(calls, ["x", "wechat"]);
  assert.equal(result.results[0].publishStatus, "confirmed");
  assert.equal(result.failures[0].platform, "x");
});
~~~

- [ ] **Step 2: 确认失败**

Run: npm test -- src/lib/publisher.test.ts src/lib/platform-publishing.test.ts

Expected: FAIL，适配器检查或 resolvePublishDir 不存在。

- [ ] **Step 3: 实现分平台发布**

publisher.ts 在启动 content-factory 子进程前调用 assertPlatformAdapterAvailable(platform)；小红书、哔哩哔哩、X 必须抛出精确错误“录入脚本尚未接入：{platform}”。publish-service.ts 以微信最后的顺序逐个平台调用，并对每次失败收集而非中断：

~~~ts
const publishDir = resolvePublishDir(item, platform);
await writePlatformPublishManifest(publishDir, platform, item, config.contentFactoryDir, overrides);
await publishWithContentFactoryPlatform(publishDir, platform, options);
~~~

~~~ts
for (const platform of platformsToPublish) {
  try { results.push(await publishOnePlatform(platform)); }
  catch (error) { failures.push({ platform, message: error instanceof Error ? error.message : String(error) }); }
}
if (failures.length) throw new PublishSequenceError(
  failures.map((failure) => failure.platform + ": " + failure.message).join("\n"),
  failures[0].platform, results, failures,
);
~~~

platform-publishing.ts 改为接收 publishDir 和 platform，把 manifest 写到该目录。publish-title-repair.ts 按 publishDir 读 Markdown。API 将 platformTitles 校验由固定三键改为 z.record(z.string(), z.string())，仍拒绝非字符串。

- [ ] **Step 4: 写入状态与转绿**

发布成功更新 platformArtifacts[platform].publishStatus 为 result.publishStatus；微信仅在 content-factory 返回 confirmed 与 URL 后可写入 confirmed，wechat-qr-ready 事件最多写入 qr-ready。PublishSequenceError 中失败平台更新为 failed 并保留错误。任何启用平台失败时整体任务仍为 failed，但已成功结果不丢失。

新增 publisher 回归测试：wechat-qr-ready 生命周期事件不会创建 published/confirmed 记录；仅包含 postUrl 且 publishStatus 为 confirmed 的结果才能使微信平台产物写入 confirmed。保留现有 Telegram 约 30 分钟二维码提示与二维码超时通知断言。

Run: npm test -- src/lib/publisher.test.ts src/lib/platform-publishing.test.ts src/lib/publish-title-repair.test.ts

Expected: PASS，未启动真实浏览器或 content-factory。

- [ ] **Step 5: 提交**

~~~bash
git add src/lib/publisher.ts src/lib/publisher.test.ts src/lib/publish-service.ts src/lib/platform-publishing.ts src/lib/platform-publishing.test.ts src/lib/publish-title-repair.ts src/app/api/items/[id]/publish/route.ts
git commit -m "feat: 按平台产物发布并标记未接入脚本"
~~~

### Task 5: 配置、编辑器、展示与完整验证

**Files:**
- Create: src/lib/app-config.test.ts
- Modify: src/lib/app-config.ts, src/components/settings-client.tsx
- Modify: src/components/prompts-client.tsx, src/components/dashboard-client.tsx
- Modify: README.md, .env.example

**Interfaces:**
- Consumes: platformDefinitions；组件中不得复制平台字符串。
- Produces: 六平台选择、外层平台和内层提示词编辑、平台产物详情。

- [ ] **Step 1: 写失败测试**

~~~ts
test("accepts all supported platforms and still puts WeChat last", () => {
  assert.deepEqual(orderPublishPlatforms(["wechat", "x", "xiaohongshu"]), ["x", "xiaohongshu", "wechat"]);
});

test("filters unknown configured platforms", () => {
  assert.deepEqual(normalizePublishPlatformsForTest({ publishPlatforms: ["x", "unknown"] }).publishPlatforms, ["x"]);
});
~~~

- [ ] **Step 2: 确认失败**

Run: npm test -- src/lib/app-config.test.ts

Expected: FAIL，x 未在支持清单中或测试导出不存在。

- [ ] **Step 3: 实现 UI 与配置**

app-config.ts 从 platformDefinitions 导出 supportedPublishPlatforms，保持微信最后。settings-client.tsx 使用该常量生成 Checkbox.Group。prompts-client.tsx 使用外层平台 Tabs、内层三段提示词 Tabs 和 InputNumber(min=0, max=1, step=0.1)，保存形如：

~~~ts
{ prompts: {
  x: {
    article_main: "基于参考内容写成适合 X 的短帖。",
    article_format: "只输出 Markdown 正文与 IMAGE_PROMPT 标签。",
    article_repair: "只修复标签格式，不改写正文。",
    polishLevel: 0.6,
  },
} }
~~~

dashboard-client.tsx 增加“平台产物”区块，逐项显示平台、目录、Markdown、封面、生成状态、发布状态和错误；原 newDir 显示仅保留给历史记录。

README 记录新目录、隔离规则和适配器接入要求；.env.example 保持仅已接入三平台为默认值，并声明未接入平台启用后会在发布阶段明确失败。

- [ ] **Step 4: 全量验证与提交**

Run: npm test && npm run typecheck && npm --prefix content-factory test && node --check content-factory/Ltool/scripts/collector-publish.js

Expected: 全部单测、类型检查和 content-factory 测试通过；发布脚本语法检查通过；不启动或并行运行任何 Edge/Ltool 发布流程。

Run: npm run automation:self-test

Expected: fixture 仅采集一次，每个已启用已接入平台都有独立产物；若启用未接入平台，则出现“录入脚本尚未接入”且没有伪成功。

Run: git diff --check

Expected: 无输出。

~~~bash
git add src/lib/app-config.ts src/lib/app-config.test.ts src/components/settings-client.tsx src/components/prompts-client.tsx src/components/dashboard-client.tsx README.md .env.example
git commit -m "feat: 配置六个平台并展示独立产物"
~~~

## 计划自检

- 覆盖：任务 1 是模型和路径；任务 2 是提示词隔离；任务 3 是一次采集、多份生成；任务 4 是分平台发布、旧任务兼容和未接入失败；任务 5 是 UI、执行入口和验证。
- 一致性：所有任务统一使用 PlatformId、platformArtifacts、platformDir、resolvePublishDir 和 hasPublishReadyPlatformArtifacts。
- 边界：不实现小红书、哔哩哔哩、X 的浏览器录入动作，不改变微信确认契约。
