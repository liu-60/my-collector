import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { captureUrlToOld } from "./content";
import { getAppConfig } from "./app-config";
import { copyLargestImageToCover, findImagesRecursively } from "./cover-image";
import { generateImageToDir } from "./image-generation";
import { createCollectorItem, getCollectorItem, nextProcessableItem, saveCollectorItems, updateCollectorItem } from "./items";
import { generateArticleWithDeepSeek } from "./llm";
import { newDir, oldDir } from "./paths";
import { publishCollectorItem } from "./publish-service";
import { hasPublishReadyAssets } from "./publication";
import { getPrompt } from "./prompt";
import { getRedisClient } from "./redis";
import { clearCurrentAutomationTask, setCurrentAutomationTask } from "./task-status";
import { saveTaskLog } from "./task-logs";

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
  await logItemStep(item.id, item.number, "automation", "started", `Processing ${item.url}`);

  try {
    const itemOldDir = oldDir(item.number);
    const itemNewDir = newDir(item.number);

    await logItemStep(item.id, item.number, "capture", "started", item.url);
    const captured = await captureUrlToOld(item.url, itemOldDir);
    await logItemStep(
      item.id,
      item.number,
      "capture",
      "success",
      `Captured markdown and ${captured.imagePaths.length} image(s)`,
    );

    const prompt = await getPrompt();
    await logItemStep(item.id, item.number, "article-llm", "started", "Generating article markdown");
    const generated = await generateArticleWithDeepSeek({
      sourceMarkdown: captured.markdown,
      prompt,
      newDir: itemNewDir,
    });
    await logItemStep(item.id, item.number, "article-llm", "success", generated.markdownPath);

    const generatedImagePath = options.writeSelfTestImage
      ? await writeRandomPng(path.join(itemNewDir, "self-test-cover.png"))
      : await generateImageWithCollectedFallback({
          prompt: generated.imagePrompt,
          outputDir: itemNewDir,
          oldDir: itemOldDir,
          itemId: item.id,
          itemNumber: item.number,
        });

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
      await clearCurrentAutomationTask(`Published #${item.number}`);
      await logItemStep(item.id, item.number, "automation", "success", `Published #${item.number}`);
      console.log(`Done #${item.number}: ${published?.status || "published"}`);
      return;
    }

    await clearCurrentAutomationTask(`Completed #${item.number}`);
    await logItemStep(item.id, item.number, "automation", "success", `Completed #${item.number}`);
    console.log(`Done #${item.number}: ${updated.status}`);
  } catch (error) {
    const latest = await getCollectorItem(redis, item.id);

    if (latest) {
      await updateCollectorItem(redis, {
        ...latest,
        status: "failed",
        errorMessage: error instanceof Error ? error.message : "automation task failed",
      });
    }

    await clearCurrentAutomationTask(`Failed #${item.number}`);
    await logItemStep(
      item.id,
      item.number,
      "automation",
      "failed",
      error instanceof Error ? error.message : "automation task failed",
    );
    console.error(`Failed #${item.number}:`, error);
  }
}

async function generateImageWithCollectedFallback(input: {
  prompt: string;
  outputDir: string;
  oldDir: string;
  itemId: string;
  itemNumber: number;
}) {
  await logItemStep(input.itemId, input.itemNumber, "image-generation", "started", "Generating cover image");

  try {
    const generatedImagePath = await generateImageToDir(input.prompt, input.outputDir);
    if (!generatedImagePath) {
      await logItemStep(
        input.itemId,
        input.itemNumber,
        "image-generation",
        "info",
        "图片生成已关闭，使用采集到的最大图片作为封面",
      );
      const fallbackImagePath = await copyLargestOldImage(input.oldDir, input.outputDir);
      await logItemStep(input.itemId, input.itemNumber, "image-fallback", "success", `已使用采集图片：${fallbackImagePath}`);
      return fallbackImagePath;
    }
    await logItemStep(
      input.itemId,
      input.itemNumber,
      "image-generation",
      "success",
      generatedImagePath,
    );
    return generatedImagePath;
  } catch (error) {
    const message = normalizeAutomationError(error);
    await logItemStep(
      input.itemId,
      input.itemNumber,
      "image-generation",
      "failed",
      message,
    );
    if (/无图片可用/.test(message)) {
      await logItemStep(input.itemId, input.itemNumber, "image-fallback", "failed", "无图片：old 目录没有可用图片");
      throw error;
    }
    try {
      const fallbackImagePath = await copyLargestOldImage(input.oldDir, input.outputDir);
      await logItemStep(input.itemId, input.itemNumber, "image-fallback", "success", `已使用采集图片：${fallbackImagePath}`);
      return fallbackImagePath;
    } catch (fallbackError) {
      await logItemStep(
        input.itemId,
        input.itemNumber,
        "image-fallback",
        "failed",
        normalizeAutomationError(fallbackError),
      );
      throw fallbackError;
    }
  }
}

function normalizeAutomationError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/not logged in|login is missing|is not logged in|login/i.test(message)) {
    return `平台未登录：${message}`;
  }
  if (/no collected image|no available image|无图片/i.test(message)) {
    return `无图片：${message}`;
  }
  return message;
}

async function copyLargestOldImage(itemOldDir: string, outputDir: string) {
  const oldImages = await findImagesRecursively(itemOldDir);
  return copyLargestImageToCover(oldImages, outputDir);
}

async function createSelfTestItem() {
  const testDir = path.join(process.cwd(), ".self-test");
  await fs.mkdir(testDir, { recursive: true });
  const htmlPath = path.join(testDir, "source.html");
  await fs.writeFile(
    htmlPath,
    `<!doctype html><html><head><title>Collector self test</title></head><body><article><h1>Collector self test</h1><p>This local page verifies the capture, LLM, image, and queue orchestration path.</p><p>The worker should process it through the same item state machine used by real Telegram links.</p></article></body></html>`,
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
    throw new Error("self-test record was not created");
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

async function logItemStep(
  itemId: string,
  itemNumber: number,
  step: string,
  status: "started" | "success" | "failed" | "info",
  message: string,
) {
  await saveTaskLog({ itemId, itemNumber, step, status, message });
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
