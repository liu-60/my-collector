import { getAppConfig } from "./app-config";
import { getCollectorItem, updateCollectorItem } from "./items";
import { PublishSequenceError, publishWithContentFactory } from "./publisher";
import { getRedisClient } from "./redis";
import { saveTaskLog } from "./task-logs";
import { sendTelegramMessage, sendTelegramPhoto } from "./telegram";
import type { PublishResult } from "./types";

export async function publishCollectorItem(itemId: string, options: { dryRun?: boolean } = {}) {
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

  await updateCollectorItem(redis, { ...item, status: "publishing", errorMessage: "" });

  try {
    await saveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "publish",
      status: "started",
      message: `Publishing platforms: ${platformsToPublish.join(",") || "already complete"}`,
    });

    const results = platformsToPublish.length
      ? await publishWithContentFactory(item.newDir, { ...options, platforms: platformsToPublish })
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
    await notifyTelegramPublishResults(updated.telegramChatId, publishResults, updated.number, updated.id);
    return { item: updated, results };
  } catch (error) {
    item = await getCollectorItem(redis, itemId);

    if (item) {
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
        ).catch(() => undefined);
      }
    }

    throw error;
  }
}

async function notifyTelegramPublishResults(
  chatId: number,
  results: PublishResult[],
  itemNumber: number,
  itemId: string,
  heading = `#${itemNumber} publish completed`,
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
      if (result.qrScreenshot) {
        await sendTelegramPhoto(chatId, result.qrScreenshot, `#${itemNumber} WeChat publish QR`);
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
