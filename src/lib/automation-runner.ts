import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { captureUrlToOld } from "./content";
import { getAppConfig } from "./app-config";
import { generateImageToDir } from "./image-generation";
import { createCollectorItem, getCollectorItem, nextProcessableItem, saveCollectorItems, updateCollectorItem } from "./items";
import { generateArticleWithDeepSeek } from "./llm";
import { newDir, oldDir } from "./paths";
import { publishCollectorItem } from "./publish-service";
import { hasPublishReadyAssets } from "./publication";
import { getPrompt } from "./prompt";
import { getRedisClient } from "./redis";
import { clearCurrentAutomationTask, setCurrentAutomationTask } from "./task-status";

const AUTOMATION_LOCK_KEY = "collector:automation:lock";

export async function drainAutomationQueue() {
  const redis = await getRedisClient();
  const lockToken = await acquireAutomationLock(redis);

  if (!lockToken) {
    console.log("Automation drain skipped: worker already running.");
    return;
  }

  try {
    while (await processNextAutomationItem()) {
      // Drain all currently queued unprocessed records.
    }

    await clearCurrentAutomationTask();
  } finally {
    await releaseAutomationLock(redis, lockToken);
  }
}

export async function processOneAutomationItem() {
  const redis = await getRedisClient();
  const lockToken = await acquireAutomationLock(redis);

  if (!lockToken) {
    console.log("Automation once skipped: worker already running.");
    return;
  }

  try {
    await processNextAutomationItem();
  } finally {
    await releaseAutomationLock(redis, lockToken);
  }
}

export async function runAutomationSelfTest() {
  const item = await createSelfTestItem();
  await processAutomationItem(item.id, { writeSelfTestImage: true });
}

async function processNextAutomationItem() {
  const redis = await getRedisClient();
  const item = await nextProcessableItem(redis);

  if (!item) {
    return false;
  }

  await processAutomationItem(item.id);
  return true;
}

async function processAutomationItem(itemId: string, options: { writeSelfTestImage?: boolean } = {}) {
  const redis = await getRedisClient();
  const item = await getCollectorItem(redis, itemId);

  if (!item) {
    return;
  }

  console.log(`Processing #${item.number}: ${item.url}`);
  await setCurrentAutomationTask(item);
  await updateCollectorItem(redis, { ...item, status: "processing", errorMessage: "" });

  try {
    const itemOldDir = oldDir(item.number);
    const itemNewDir = newDir(item.number);
    const captured = await captureUrlToOld(item.url, itemOldDir);
    const prompt = await getPrompt();
    const generated = await generateArticleWithDeepSeek({
      sourceMarkdown: captured.markdown,
      prompt,
      newDir: itemNewDir,
    });

    const generatedImagePath = options.writeSelfTestImage
      ? await writeRandomPng(path.join(itemNewDir, "self-test-cover.png"))
      : await generateImageToDir(generated.imagePrompt, itemNewDir);

    let updated = await getCollectorItem(redis, item.id);

    if (!updated) {
      throw new Error(`Record no longer exists: ${item.id}`);
    }

    updated = {
      ...updated,
      status: "completed",
      artifactUrl: path.dirname(itemNewDir),
      oldDir: itemOldDir,
      newDir: itemNewDir,
      oldMarkdownPath: captured.markdownPath,
      newMarkdownPath: generated.markdownPath,
      imagePrompt: generated.imagePrompt,
      generatedImagePath,
      errorMessage: "",
    };

    const readyToPublish = await hasPublishReadyAssets(updated);

    if (readyToPublish) {
      updated = { ...updated, status: "pending_publish" };
    }

    await updateCollectorItem(redis, updated);

    const appConfig = await getAppConfig();
    if (readyToPublish && appConfig.autoPublishEnabled && !options.writeSelfTestImage) {
      console.log(`Publishing #${item.number}: ${appConfig.publishPlatforms.join(",")}`);
      await publishCollectorItem(item.id);
      const published = await getCollectorItem(redis, item.id);
      await clearCurrentAutomationTask(`已发布 #${item.number}`);
      console.log(`Done #${item.number}: ${published?.status || "published"}`);
      return;
    }

    await clearCurrentAutomationTask(`已完成 #${item.number}`);
    console.log(`Done #${item.number}: ${updated.status}`);
  } catch (error) {
    const latest = await getCollectorItem(redis, item.id);

    if (latest) {
      await updateCollectorItem(redis, {
        ...latest,
        status: "failed",
        errorMessage: error instanceof Error ? error.message : "自动化任务失败。",
      });
    }

    await clearCurrentAutomationTask(`处理失败 #${item.number}`);
    console.error(`Failed #${item.number}:`, error);
  }
}

async function createSelfTestItem() {
  const testDir = path.join(process.cwd(), ".self-test");
  await fs.mkdir(testDir, { recursive: true });
  const htmlPath = path.join(testDir, "source.html");
  await fs.writeFile(
    htmlPath,
    `<!doctype html><html><head><title>中国开发者与 AI 工具链信任</title></head><body><article><h1>中国开发者与 AI 工具链信任</h1><p>一次 AI 平台规则变化，让开发者重新审视工具链自主能力、模型生态和技术信任边界。</p><p>当平台掌握规则解释权，开发者需要更可控的基础设施和更透明的技术协作环境。</p></article></body></html>`,
    "utf8",
  );

  const redis = await getRedisClient();
  const item = createCollectorItem({
    url: pathToFileURL(htmlPath).toString(),
    telegramMessageId: 0,
    telegramChatId: 0,
  });
  await saveCollectorItems(redis, [item]);
  const saved = await getCollectorItem(redis, item.id);

  if (!saved) {
    throw new Error("自测记录创建失败。");
  }

  return saved;
}

async function writeRandomPng(outputPath: string) {
  const color = Buffer.from([
    Math.floor(Math.random() * 255),
    Math.floor(Math.random() * 255),
    Math.floor(Math.random() * 255),
  ]);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYAAAAAMAAWgmWQ0AAAAASUVORK5CYII=",
    "base64",
  );
  color.copy(png, 41);
  await fs.writeFile(outputPath, png);
  return outputPath;
}

async function acquireAutomationLock(redis: Awaited<ReturnType<typeof getRedisClient>>) {
  const lockToken = crypto.randomUUID();
  const result = await redis.set(AUTOMATION_LOCK_KEY, lockToken, {
    NX: true,
    PX: 30 * 60 * 1000,
  });

  return result === "OK" ? lockToken : null;
}

async function releaseAutomationLock(redis: Awaited<ReturnType<typeof getRedisClient>>, lockToken: string) {
  await redis.eval(
    `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`,
    {
      keys: [AUTOMATION_LOCK_KEY],
      arguments: [lockToken],
    },
  );
}
