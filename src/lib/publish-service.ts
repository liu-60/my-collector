import { getAppConfig } from "./app-config";
import { acquirePublishLock, maintainPublishLock, releasePublishLock } from "./automation-lock";
import { getCollectorItem, updateCollectorItem } from "./items";
import { PublishSequenceError, publishWithContentFactory, type PublishLifecycleEvent } from "./publisher";
import { buildPlatformPublishPlan, writePlatformPublishManifest } from "./platform-publishing";
import { getRedisClient } from "./redis";
import { saveTaskLog } from "./task-logs";
import { sendTelegramMessage, sendTelegramPhoto } from "./telegram";
import type { CollectorItem, PublishResult } from "./types";

type CollectorPublishOptions = {
  dryRun?: boolean;
  platformTitles?: Record<string, string>;
  waitForLockMs?: number;
};

export async function getCollectorItemPublishPlan(itemId: string, overrides: Record<string, string> = {}) {
  const redis = await getRedisClient();
  const item = await getCollectorItem(redis, itemId);
  if (!item) throw new Error("not found");
  const config = await getAppConfig();
  const completed = new Set(item.publishResults.map((result) => result.platform));
  const pending = config.publishPlatforms.filter((platform) => !completed.has(platform));
  return buildPlatformPublishPlan(item, pending, config.contentFactoryDir, overrides);
}

export async function publishCollectorItem(
  itemId: string,
  options: CollectorPublishOptions = {},
) {
  if (options.dryRun) {
    return { dryRun: true, plan: await getCollectorItemPublishPlan(itemId, options.platformTitles) };
  }
  const lockRedis = await getRedisClient();
  const lockToken = await waitForPublishLock(lockRedis, options.waitForLockMs || 0);
  if (!lockToken) throw new PublishConflictError("已有发布任务正在运行，请等待完成后重试");
  const stopLockHeartbeat = maintainPublishLock(lockRedis, lockToken);
  try {
    return await publishCollectorItemWithLock(itemId, options);
  } finally {
    stopLockHeartbeat();
    await releasePublishLock(lockRedis, lockToken);
  }
}

async function publishCollectorItemWithLock(
  itemId: string,
  options: CollectorPublishOptions = {},
) {
  const redis = await getRedisClient();
  let item = await getCollectorItem(redis, itemId);

  if (!item) {
    throw new Error("not found");
  }

  if (!item.newDir) {
    throw new Error("newDir is missing");
  }

  const config = await getAppConfig();
  const existingResults = options.dryRun ? [] : item.publishResults;
  const existingPlatforms = new Set(existingResults.map((result) => result.platform));
  const platformsToPublish = config.publishPlatforms.filter((platform) => !existingPlatforms.has(platform));
  const { plan, manifestPath } = await writePlatformPublishManifest(
    item,
    platformsToPublish,
    config.contentFactoryDir,
    options.platformTitles,
  );
  item = {
    ...item,
    platformTitles: {
      ...item.platformTitles,
      ...Object.fromEntries(plan.platforms.map((entry) => [entry.platform, entry.title])),
    },
  };
  const publishItemSnapshot = item;

  await updateCollectorItem(redis, { ...item, status: "publishing", errorMessage: "" });
  const qrNotifiedPlatforms = new Set<string>();

  try {
    await saveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "publish",
      status: "started",
      message: `Publishing platforms: ${platformsToPublish.join(",") || "already complete"}; manifest=${manifestPath}`,
    });

    const results = platformsToPublish.length
      ? await publishWithContentFactory(item.newDir, {
          ...options,
          platforms: platformsToPublish,
          onEvent: async (event) => {
            if (await notifyTelegramPublishEvent(publishItemSnapshot, event)) qrNotifiedPlatforms.add(event.platform);
          },
        })
      : [];
    item = await getCollectorItem(redis, itemId);

    if (!item) {
      throw new Error("not found");
    }

    const publishedAt = new Date().toISOString();
    const publishResults = mergePublishResults(existingResults, results.map((result) => ({
      platform: result.platform,
      title: result.title || "",
      postUrl: result.postUrl,
      publishStatus: result.publishStatus || "",
      qrScreenshot: result.qrScreenshot || "",
      publishedAt,
    })), config.publishPlatforms);
    const primary = publishResults[0];
    const updated = {
      ...item,
      status: "published" as const,
      publishUrl: primary?.postUrl || "",
      publishPlatform: publishResults.map((result) => result.platform).join(","),
      publishResults,
      publishedAt,
      errorMessage: "",
    };

    await updateCollectorItem(redis, updated);
    await saveTaskLog({
      itemId: updated.id,
      itemNumber: updated.number,
      step: "publish",
      status: "success",
      message: `Published platforms: ${publishResults.map((result) => result.platform).join(",")}`,
    });
    await notifyTelegramPublishResults(
      updated.telegramChatId,
      publishResults,
      updated.number,
      updated.id,
      undefined,
      qrNotifiedPlatforms,
    ).catch(() => undefined);
    return { item: updated, results };
  } catch (error) {
    item = await getCollectorItem(redis, itemId);

    if (item) {
      if (qrNotifiedPlatforms.has("wechat") && item.telegramChatId) {
        await sendTelegramMessage(
          item.telegramChatId,
          `#${item.number} 微信发布流程未完成，先前发送的二维码已失效，请勿继续扫码。`,
        ).catch(() => undefined);
      }
      const publishedAt = new Date().toISOString();
      const completedResults = error instanceof PublishSequenceError
        ? mergePublishResults(existingResults, error.completedResults.map((result) => ({
            platform: result.platform,
            title: result.title || "",
            postUrl: result.postUrl,
            publishStatus: result.publishStatus || "",
            qrScreenshot: result.qrScreenshot || "",
            publishedAt,
          })), config.publishPlatforms)
        : item.publishResults;

      await updateCollectorItem(redis, {
        ...item,
        status: "failed",
        publishUrl: completedResults[0]?.postUrl || item.publishUrl,
        publishPlatform: completedResults.length
          ? completedResults.map((result) => result.platform).join(",")
          : item.publishPlatform,
        publishResults: completedResults,
        errorMessage: error instanceof Error ? error.message : "publish failed",
      });
      await saveTaskLog({
        itemId: item.id,
        itemNumber: item.number,
        step: "publish",
        status: "failed",
        message: error instanceof Error ? error.message : "publish failed",
      });
      if (error instanceof PublishSequenceError) {
        for (const failure of error.failedResults) {
          await saveTaskLog({
            itemId: item.id,
            itemNumber: item.number,
            step: `publish:${failure.platform}`,
            status: "failed",
            message: failure.message,
            details: failure.details,
          });
        }
      }
      if (completedResults.length) {
        await notifyTelegramPublishResults(
          item.telegramChatId,
          completedResults,
          item.number,
          item.id,
          `#${item.number} partial publish results (overall failed)`,
          qrNotifiedPlatforms,
        ).catch(() => undefined);
      }
    }

    throw error;
  }
}

async function waitForPublishLock(
  redis: Awaited<ReturnType<typeof getRedisClient>>,
  waitMs: number,
) {
  const deadline = Date.now() + waitMs;
  while (true) {
    const token = await acquirePublishLock(redis);
    if (token) return token;
    if (Date.now() >= deadline) return null;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 2000));
  }
}

export class PublishConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublishConflictError";
  }
}

async function notifyTelegramPublishResults(
  chatId: number,
  results: PublishResult[],
  itemNumber: number,
  itemId: string,
  heading = `#${itemNumber} publish completed`,
  qrNotifiedPlatforms = new Set<string>(),
) {
  if (!chatId) {
    return;
  }

  const lines = results.map((result) => {
    const suffix = result.publishStatus ? ` (${result.publishStatus})` : "";
    return `${result.platform}${suffix}: ${result.postUrl}`;
  });

  try {
    await sendTelegramMessage(chatId, [heading, ...lines].join("\n"));
    for (const result of results) {
      if (result.qrScreenshot && !qrNotifiedPlatforms.has(result.platform)) {
        await sendTelegramPhoto(chatId, result.qrScreenshot, `#${itemNumber} 微信发布二维码（发布已确认）`);
      }
    }
    await saveTaskLog({
      itemId,
      itemNumber,
      step: "telegram-callback",
      status: "success",
      message: `Sent publish callback for #${itemNumber}`,
    });
  } catch (error) {
    await saveTaskLog({
      itemId,
      itemNumber,
      step: "telegram-callback",
      status: "failed",
      message: error instanceof Error ? error.message : "Telegram callback failed",
    });
    throw error;
  }
}

async function notifyTelegramPublishEvent(
  item: CollectorItem,
  event: PublishLifecycleEvent,
) {
  if (!item.telegramChatId) return false;
  try {
    await sendTelegramPhoto(
      item.telegramChatId,
      event.qrScreenshot,
      `#${item.number} 微信发布二维码。请在约 ${event.validForMinutes} 分钟内扫码并完成管理员确认；系统会保持浏览器打开并等待确认结果。`,
    );
    await saveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "publish:wechat-qr",
      status: "success",
      message: `QR sent to Telegram; waiting for confirmation until ${event.expiresAt}`,
    });
    return true;
  } catch (error) {
    await saveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "publish:wechat-qr",
      status: "failed",
      message: error instanceof Error ? error.message : "Telegram QR callback failed",
    });
    return false;
  }
}

function mergePublishResults(
  existingResults: PublishResult[],
  newResults: PublishResult[],
  platformOrder: string[],
) {
  const byPlatform = new Map<string, PublishResult>();

  for (const result of existingResults) {
    byPlatform.set(result.platform, result);
  }
  for (const result of newResults) {
    byPlatform.set(result.platform, result);
  }

  return Array.from(byPlatform.values()).sort((left, right) => {
    const leftIndex = platformOrder.indexOf(left.platform);
    const rightIndex = platformOrder.indexOf(right.platform);
    return (leftIndex === -1 ? Number.MAX_SAFE_INTEGER : leftIndex)
      - (rightIndex === -1 ? Number.MAX_SAFE_INTEGER : rightIndex);
  });
}
