import fs from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { interleaveCollectedImages } from "./article-formatting";
import { captureUrlToOld } from "./content";
import { acquireAutomationLock, maintainAutomationLock, releaseAutomationLock } from "./automation-lock";
import { getAppConfig } from "./app-config";
import { clearManagedCoverFiles, copyLargestImageToCover, findImagesRecursively } from "./cover-image";
import { generateImageToDir } from "./image-generation";
import { createCollectorItem, getCollectorItem, nextProcessableItem, saveCollectorItems, updateCollectorItem } from "./items";
import { generateArticleWithDeepSeek, type GeneratedArticle } from "./llm";
import { itemRoot, oldDir, platformDir } from "./paths";
import type { PlatformId } from "./platforms";
import { publishCollectorItem, resolveItemPublishPlatforms } from "./publish-service";
import { hasPublishReadyPlatformArtifacts } from "./publication";
import { getRedisClient } from "./redis";
import { clearCurrentAutomationTask, setCurrentAutomationTask } from "./task-status";
import { saveTaskLog } from "./task-logs";
import type { CollectorItem } from "./types";

export async function drainAutomationQueue() {
  const redis = await getRedisClient();
  const lockToken = await acquireAutomationLock(redis);

  if (!lockToken) {
    console.log("Automation drain skipped: worker already running.");
    return false;
  }
  const stopLockHeartbeat = maintainAutomationLock(redis, lockToken);

  try {
    while (await processNextAutomationItem()) {
      // Drain all currently queued unprocessed records.
    }

    await clearCurrentAutomationTask();
    return true;
  } finally {
    stopLockHeartbeat();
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
  const stopLockHeartbeat = maintainAutomationLock(redis, lockToken);

  try {
    await processNextAutomationItem();
  } finally {
    stopLockHeartbeat();
    await releaseAutomationLock(redis, lockToken);
  }
}

export async function runAutomationSelfTest() {
  const redis = await getRedisClient();
  const lockToken = await acquireAutomationLock(redis);
  if (!lockToken) throw new Error("Automation self-test skipped because another task owns the worker lock.");
  const stopLockHeartbeat = maintainAutomationLock(redis, lockToken);
  let fixture: Awaited<ReturnType<typeof startSelfTestFixture>> | null = null;
  try {
    fixture = await startSelfTestFixture();
    const item = await createSelfTestItem(fixture.url);
    let publishTriggered = false;
    await processAutomationItem(item.id, {
      forceCollectedCover: true,
      publisher: async (publishedItemId) => {
        if (publishedItemId !== item.id) throw new Error(`Self-test published the wrong item: ${publishedItemId}`);
        publishTriggered = true;
      },
    });
    const completed = await getCollectorItem(await getRedisClient(), item.id);
    if (completed?.status !== "pending_publish") {
      throw new Error(`Self-test did not reach pending_publish with a collected cover: ${completed?.status || "missing"}`);
    }
    if (!publishTriggered) {
      throw new Error("Self-test did not trigger the automatic publish handoff. Check AUTO_PUBLISH_ENABLED.");
    }
    for (const [platform, artifact] of Object.entries(completed.platformArtifacts)) {
      if (!artifact || !/collected-cover\.(?:png|jpe?g|webp|gif)$/i.test(artifact.coverImagePath)) {
        throw new Error(`Self-test did not create a collected cover for ${platform}.`);
      }
      const cover = await fs.stat(artifact.coverImagePath);
      if (cover.size !== fixture.largestImageSize) {
        throw new Error(
          `Self-test selected the wrong captured image for ${platform}: expected ${fixture.largestImageSize} bytes, received ${cover.size}`,
        );
      }
    }
    console.log(
      `Self-test passed #${completed.number}: ${Object.keys(completed.platformArtifacts).length} platform cover(s), ${fixture.largestImageSize} bytes; auto-publish=triggered`,
    );
  } finally {
    if (fixture) await fixture.close();
    stopLockHeartbeat();
    await releaseAutomationLock(redis, lockToken);
  }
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

async function processAutomationItem(
  itemId: string,
  options: {
    forceCollectedCover?: boolean;
    skipAutoPublish?: boolean;
    publisher?: (itemId: string, options: { waitForLockMs: number }) => Promise<unknown>;
  } = {},
) {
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
    const appConfig = await getAppConfig();
    const publishPlatforms = resolveItemPublishPlatforms(item, appConfig.publishPlatforms as PlatformId[]);

    await logItemStep(item.id, item.number, "capture", "started", item.url);
    const captured = await captureUrlToOld(item.url, itemOldDir);
    await logItemStep(
      item.id,
      item.number,
      "capture",
      "success",
      `Captured markdown and ${captured.imagePaths.length} image(s)`,
    );

    let updated = await getCollectorItem(redis, item.id);
    if (!updated) throw new Error(`Record no longer exists: ${item.id}`);
    updated = {
      ...updated,
      artifactUrl: itemRoot(item.number),
      oldDir: itemOldDir,
      oldMarkdownPath: captured.markdownPath,
      newDir: "",
      newMarkdownPath: "",
      imagePrompt: "",
      generatedImagePath: "",
      errorMessage: "",
    };
    await updateCollectorItem(redis, updated);

    updated = await generatePlatformArtifacts({
      item: updated,
      platforms: publishPlatforms,
      sourceMarkdown: captured.markdown,
      sourceImagePaths: captured.imagePaths,
      oldDir: itemOldDir,
      generateArticle: async (input) => {
        await logItemStep(item.id, item.number, `article-llm:${input.platform}`, "started", "Generating article markdown");
        const generated = await generateArticleWithDeepSeek(input);
        await logItemStep(item.id, item.number, `article-llm:${input.platform}`, "success", generated.markdownPath);
        return generated;
      },
      generateCover: ({ platform, prompt, outputDir }) => generateImageWithCollectedFallback({
        platform,
        prompt,
        outputDir,
        oldDir: itemOldDir,
        itemId: item.id,
        itemNumber: item.number,
        generateImage: options.forceCollectedCover ? async () => "" : generateImageToDir,
      }),
      saveItem: (next) => updateCollectorItem(redis, next),
    });

    if (updated.status === "failed") {
      await clearCurrentAutomationTask(`Failed #${item.number}`);
      await logItemStep(item.id, item.number, "automation", "failed", updated.errorMessage);
      console.error(`Failed #${item.number}: ${updated.errorMessage}`);
      return;
    }

    const readyToPublish = await hasPublishReadyPlatformArtifacts(updated, publishPlatforms);

    if (readyToPublish) {
      updated = { ...updated, status: "pending_publish" };
    } else {
      updated = { ...updated, status: "completed" };
    }

    await updateCollectorItem(redis, updated);

    if (readyToPublish && appConfig.autoPublishEnabled && !options.skipAutoPublish) {
      console.log(`Publishing #${item.number}: ${publishPlatforms.join(",")}`);
      await (options.publisher || publishCollectorItem)(item.id, { waitForLockMs: 45 * 60 * 1000 });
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

export async function generatePlatformArtifacts(input: {
  item: CollectorItem;
  platforms: PlatformId[];
  sourceMarkdown: string;
  sourceImagePaths?: string[];
  oldDir: string;
  outputDirFor?: (platform: PlatformId) => string;
  generateArticle?: (input: {
    sourceMarkdown: string;
    platform: PlatformId;
    outputDir: string;
    personaId: CollectorItem["personaId"];
  }) => Promise<GeneratedArticle>;
  generateCover?: (input: { platform: PlatformId; prompt: string; outputDir: string; oldDir: string }) => Promise<string>;
  saveItem: (item: CollectorItem) => Promise<void>;
}) {
  let updated = input.item.targetPublishPlatforms.length === 0
    ? {
      ...input.item,
      platformArtifacts: Object.fromEntries(
        Object.entries(input.item.platformArtifacts).filter(([platform]) => input.platforms.includes(platform as PlatformId)),
      ),
    }
    : input.item;
  const failures: string[] = [];

  for (const platform of input.platforms) {
    const outputDir = input.outputDirFor?.(platform) ?? platformDir(updated.number, platform);
    updated = {
      ...updated,
      platformArtifacts: {
        ...updated.platformArtifacts,
        [platform]: {
          dir: outputDir,
          generationStatus: "pending",
          publishStatus: "not_started",
          errorMessage: "",
        },
      },
    };
    await input.saveItem(updated);

    try {
      await fs.mkdir(outputDir, { recursive: true });
      let generated = await (input.generateArticle ?? generateArticleWithDeepSeek)({
        sourceMarkdown: input.sourceMarkdown,
        platform,
        outputDir,
        personaId: updated.personaId,
      });
      generated = await interleaveCollectedImages({
        platform,
        generated,
        outputDir,
        oldDir: input.oldDir,
        sourceImagePaths: input.sourceImagePaths || [],
      });
      const coverImagePath = await (input.generateCover ?? ((coverInput) => generateImageWithCollectedFallback({
        ...coverInput,
        itemId: updated.id,
        itemNumber: updated.number,
      })))({
        prompt: generated.imagePrompt,
        platform,
        outputDir,
        oldDir: input.oldDir,
      });
      updated = {
        ...updated,
        platformArtifacts: {
          ...updated.platformArtifacts,
          [platform]: {
            dir: outputDir,
            markdownPath: generated.markdownPath,
            imagePrompt: generated.imagePrompt,
            coverImagePath,
            title: generated.title,
            ...(generated.qualityScore === undefined ? {} : { qualityScore: generated.qualityScore }),
            ...(generated.qualityIssues === undefined ? {} : { qualityIssues: generated.qualityIssues }),
            ...(generated.qualityRevisionCount === undefined ? {} : { qualityRevisionCount: generated.qualityRevisionCount }),
            generationStatus: "generated",
            publishStatus: "not_started",
            errorMessage: "",
          },
        },
      };
    } catch (error) {
      const message = normalizeAutomationError(error);
      failures.push(`${platform}: ${message}`);
      updated = {
        ...updated,
        platformArtifacts: {
          ...updated.platformArtifacts,
          [platform]: {
            ...updated.platformArtifacts[platform],
            dir: outputDir,
            generationStatus: "failed",
            publishStatus: "not_started",
            errorMessage: message,
          },
        },
      };
    }

    await input.saveItem(updated);
  }

  if (failures.length > 0) {
    updated = { ...updated, status: "failed", errorMessage: failures.join("; ") };
    await input.saveItem(updated);
  }

  return updated;
}

async function generateImageWithCollectedFallback(input: {
  platform: PlatformId;
  prompt: string;
  outputDir: string;
  oldDir: string;
  itemId: string;
  itemNumber: number;
  generateImage?: typeof generateImageToDir;
}) {
  await clearManagedCoverFiles(input.outputDir);
  await logItemStep(input.itemId, input.itemNumber, "image-generation", "started", "Generating cover image");

  try {
    const generatedImagePath = await (input.generateImage || generateImageToDir)(input.prompt, input.outputDir, { platform: input.platform });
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

async function createSelfTestItem(url: string) {
  const redis = await getRedisClient();
  const item = createCollectorItem({
    url,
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

async function startSelfTestFixture() {
  const smallImage = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 20, g: 80, b: 140 } },
  }).jpeg().toBuffer();
  const largeImage = await sharp(
    Buffer.from(Array.from({ length: 256 * 256 * 3 }, (_, index) => (index * 23) % 251)),
    { raw: { width: 256, height: 256, channels: 3 } },
  ).png({ compressionLevel: 0 }).toBuffer();
  const server = createServer((request, response) => {
    if (request.url === "/small.jpg") {
      response.writeHead(200, { "content-type": "image/jpeg" });
      response.end(smallImage);
      return;
    }
    if (request.url === "/large.png") {
      response.writeHead(200, { "content-type": "image/png" });
      response.end(largeImage);
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html><head><title>Collector self test</title></head><body><article><h1>Collector self test</h1><p>This page verifies capture, rewrite, collected-cover selection, and queue orchestration.</p><img src="/small.jpg"><img src="/large.png"></article></body></html>`);
  });
  await new Promise<void>((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolvePromise());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}/article`,
    largestImageSize: largeImage.length,
    close: () => new Promise<void>((resolvePromise, reject) => {
      server.close((error) => error ? reject(error) : resolvePromise());
    }),
  };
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
