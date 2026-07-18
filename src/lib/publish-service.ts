import { getAppConfig } from "./app-config";
import { acquirePublishLock, maintainPublishLock, releasePublishLock } from "./automation-lock";
import { getCollectorItem, updateCollectorItem } from "./items";
import {
  PublishSequenceError,
  publishWithContentFactoryPlatform,
  type PublishAttemptInfo,
  type PublishLifecycleEvent,
  type SuccessfulPublishResult,
} from "./publisher";
import {
  buildPlatformPublishPlan,
  publishPlatformArtifacts,
  writePlatformPublishManifest,
} from "./platform-publishing";
import { orderPublishPlatforms, platformIdSchema, type PlatformId } from "./platforms";
import {
  formatPublishFailureNotification,
  recordPublishFailureKnowledge,
  type PublishFailureKnowledge,
} from "./publish-failure-knowledge";
import { ensurePublishTitles } from "./publish-title-repair";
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
  let item = await getCollectorItem(redis, itemId);
  if (!item) throw new Error("not found");
  const config = await getAppConfig();
  const platformOrder = resolveItemPublishPlatforms(item, config.publishPlatforms);
  const completed = new Set(item.publishResults.map((result) => result.platform));
  const pending = platformOrder.filter((platform) => !completed.has(platform));
  const prepared = await preparePublishTitles(redis, item, pending, overrides, false);
  item = prepared.item;
  return buildPlatformPublishPlan(item, pending, config.contentFactoryDir, prepared.overrides);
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

  if (!item.newDir && Object.keys(item.platformArtifacts).length === 0) {
    throw new Error("发布产物缺失");
  }

  const config = await getAppConfig();
  const platformOrder = resolveItemPublishPlatforms(item, config.publishPlatforms);
  const existingResults = options.dryRun ? [] : item.publishResults;
  const existingPlatforms = new Set(existingResults.map((result) => result.platform));
  const platformsToPublish = platformOrder.filter((platform) => !existingPlatforms.has(platform));
  const prepared = await preparePublishTitles(redis, item, platformsToPublish, options.platformTitles);
  item = prepared.item;
  const publishItemSnapshot = item;

  let publishingItem: CollectorItem = { ...item, status: "publishing", errorMessage: "" };
  for (const platform of platformsToPublish) {
    publishingItem = withPlatformPublishStatus(publishingItem, platform, "publishing");
  }
  item = publishingItem;
  await updateCollectorItem(redis, item);
  const qrNotifiedPlatforms = new Set<string>();

  try {
    await safeSaveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "publish",
      status: "started",
      message: `Publishing platforms: ${platformsToPublish.join(",") || "already complete"}`,
    });

    const sequence = await publishPlatformArtifacts(
      publishItemSnapshot,
      platformsToPublish,
      async (publishDir, platform) => {
        await writePlatformPublishManifest(
          publishItemSnapshot,
          [platform],
          config.contentFactoryDir,
          prepared.overrides,
        );
        const result = await publishWithContentFactoryPlatform(publishDir, platform, {
          ...options,
          onEvent: async (event) => {
            if (event.type === "wechat-qr-ready") {
              await persistPlatformPublishStatus(redis, publishItemSnapshot.id, "wechat", "qr-ready");
              if (await notifyTelegramPublishEvent(publishItemSnapshot, event)) {
                qrNotifiedPlatforms.add(event.platform);
              }
            }
          },
          onAttempt: async (info) => savePublishAttemptLog(publishItemSnapshot, info),
        });
        return result;
      },
      async (result) => persistPlatformSuccess(redis, publishItemSnapshot.id, platformOrder, result),
    );
    if (sequence.failures.length) {
      const failed = sequence.failures.map((failure) => `${failure.platform}: ${failure.message}`).join("\n\n");
      throw new PublishSequenceError(
        `Publish failed on ${sequence.failures.map((failure) => failure.platform).join(", ")}.\n\n${failed}`,
        sequence.failures[0].platform,
        sequence.results,
        sequence.failures,
      );
    }
    const results = sequence.results;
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
    })), platformOrder);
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
    await safeSaveTaskLog({
      itemId: updated.id,
      itemNumber: updated.number,
      step: "publish",
      status: "success",
      message: `Published platforms: ${publishResults.map((result) => result.platform).join(",")}`,
    });
    await notifyTelegramPublishResults(
      updated,
      publishResults,
      undefined,
      qrNotifiedPlatforms,
    ).catch(() => undefined);
    return { item: updated, results };
  } catch (error) {
    item = await getCollectorItem(redis, itemId);

    if (item) {
      if (qrNotifiedPlatforms.has("wechat") && item.telegramChatId) {
        await sendTelegramMessage(
          telegramTarget(item),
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
          })), platformOrder)
        : item.publishResults;

      let failedItem = item;
      const completedByPlatform = new Map(
        (error instanceof PublishSequenceError ? error.completedResults : []).map((result) => [result.platform, result]),
      );
      for (const result of completedByPlatform.values()) {
        failedItem = withPlatformPublishStatus(
          failedItem,
          result.platform,
          result.publishStatus || "published",
        );
      }
      if (error instanceof PublishSequenceError) {
        for (const failure of error.failedResults) {
          const completedResult = completedByPlatform.get(failure.platform);
          failedItem = withPlatformPublishStatus(
            failedItem,
            failure.platform,
            completedResult?.publishStatus || "failed",
            failure.message,
          );
        }
      }
      await updateCollectorItem(redis, {
        ...failedItem,
        status: "failed",
        publishUrl: completedResults[0]?.postUrl || item.publishUrl,
        publishPlatform: completedResults.length
          ? completedResults.map((result) => result.platform).join(",")
          : item.publishPlatform,
        publishResults: completedResults,
        errorMessage: error instanceof Error ? error.message : "publish failed",
      });
      await safeSaveTaskLog({
        itemId: item.id,
        itemNumber: item.number,
        step: "publish",
        status: "failed",
        message: error instanceof Error ? error.message : "publish failed",
      });
      if (error instanceof PublishSequenceError) {
        const failureKnowledge: PublishFailureKnowledge[] = [];
        for (const failure of error.failedResults) {
          const knowledge = await recordPublishFailureKnowledge(failure);
          failureKnowledge.push(knowledge);
          await safeSaveTaskLog({
            itemId: item.id,
            itemNumber: item.number,
            step: `publish:${failure.platform}`,
            status: "failed",
            message: failure.message,
            details: `${failure.details || ""}\n\nKnowledge ${knowledge.fingerprint}: ${knowledge.resolutionHint}`.trim(),
          });
          await safeSaveTaskLog({
            itemId: item.id,
            itemNumber: item.number,
            step: `publish-knowledge:${failure.platform}`,
            status: "info",
            message: `${knowledge.fingerprint} occurrences=${knowledge.occurrences}; ${knowledge.resolutionHint}`,
          });
        }
        await notifyTelegramPublishFailure(item, failureKnowledge);
      }
      if (completedResults.length) {
        await notifyTelegramPublishResults(
          item,
          completedResults,
          `#${item.number} partial publish results (overall failed)`,
          qrNotifiedPlatforms,
        ).catch(() => undefined);
      }
    }

    throw error;
  }
}

async function persistPlatformSuccess(
  redis: Awaited<ReturnType<typeof getRedisClient>>,
  itemId: string,
  platformOrder: string[],
  result: SuccessfulPublishResult,
) {
  const latest = await getCollectorItem(redis, itemId);
  if (!latest) throw new Error(`发布成功后记录不存在：${itemId}`);
  const publishedAt = new Date().toISOString();
  const publishResults = mergePublishResults(latest.publishResults, [{
    platform: result.platform,
    title: result.title || "",
    postUrl: result.postUrl,
    publishStatus: result.publishStatus || "",
    qrScreenshot: result.qrScreenshot || "",
    publishedAt,
  }], platformOrder);
  const withArtifactStatus = withPlatformPublishStatus(
    latest,
    result.platform,
    result.publishStatus || "published",
  );
  await updateCollectorItem(redis, {
    ...withArtifactStatus,
    status: "publishing",
    publishUrl: publishResults[0]?.postUrl || latest.publishUrl,
    publishPlatform: publishResults.map((entry) => entry.platform).join(","),
    publishResults,
    errorMessage: "",
  });
  await safeSaveTaskLog({
    itemId: latest.id,
    itemNumber: latest.number,
    step: `publish:${result.platform}:checkpoint`,
    status: "success",
    message: `平台成功结果已持久化：${result.postUrl}`,
  });
}

async function persistPlatformPublishStatus(
  redis: Awaited<ReturnType<typeof getRedisClient>>,
  itemId: string,
  platform: string,
  status: string,
) {
  const latest = await getCollectorItem(redis, itemId);
  if (!latest) throw new Error(`发布状态更新时记录不存在：${itemId}`);
  await updateCollectorItem(redis, withPlatformPublishStatus(latest, platform, status));
}

export function withPlatformPublishStatus(
  item: CollectorItem,
  platform: string,
  publishStatus: string,
  errorMessage = "",
): CollectorItem {
  const normalized = platform === "weixin" ? "wechat" : platform;
  const parsed = platformIdSchema.safeParse(normalized);
  if (!parsed.success) return item;
  const artifact = item.platformArtifacts[parsed.data];
  if (!artifact) return item;
  return {
    ...item,
    platformArtifacts: {
      ...item.platformArtifacts,
      [parsed.data]: { ...artifact, publishStatus, errorMessage },
    },
  };
}

export function resolveItemPublishPlatforms(item: CollectorItem, fallback: readonly string[]) {
  const configured = orderPublishPlatforms(
    fallback.flatMap((platform) => {
      const parsed = platformIdSchema.safeParse(platform);
      return parsed.success ? [parsed.data] : [];
    }),
  );
  if (item.targetPublishPlatforms.length > 0) {
    return orderPublishPlatforms([...item.targetPublishPlatforms]);
  }
  const artifacts = Object.keys(item.platformArtifacts)
    .map((platform) => platformIdSchema.parse(platform));
  if (artifacts.length === 0) return configured;

  const enabledArtifacts = artifacts.filter((platform) => configured.includes(platform));
  return enabledArtifacts.length > 0 ? orderPublishPlatforms(enabledArtifacts) : configured;
}

async function notifyTelegramPublishFailure(item: CollectorItem, entries: PublishFailureKnowledge[]) {
  if (!item.telegramChatId || entries.length === 0) return;
  try {
    await sendTelegramMessage(telegramTarget(item), formatPublishFailureNotification(item.number, entries));
    await safeSaveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "telegram-callback",
      status: "success",
      message: `已发送发布失败和补偿结果：${entries.map((entry) => entry.platform).join(",")}`,
    });
  } catch (error) {
    await safeSaveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "telegram-callback",
      status: "failed",
      message: error instanceof Error ? error.message : "Telegram 发布失败通知发送失败",
    }).catch(() => undefined);
  }
}

async function preparePublishTitles(
  redis: Awaited<ReturnType<typeof getRedisClient>>,
  item: CollectorItem,
  platforms: string[],
  overrides: Record<string, string> = {},
  persist = true,
) {
  try {
    const prepared = await ensurePublishTitles({ item, platforms, overrides });
    if (prepared.repaired && persist) {
      await updateCollectorItem(redis, prepared.item);
      await safeSaveTaskLog({
        itemId: item.id,
        itemNumber: item.number,
        step: "title-llm:repair",
        status: "success",
        message: `发布前已自动修复平台标题：${platforms.join(",")}`,
      });
    }
    return prepared;
  } catch (error) {
    await safeSaveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "title-llm:repair",
      status: "failed",
      message: error instanceof Error ? error.message : "平台标题自动修复失败",
    });
    throw error;
  }
}

async function savePublishAttemptLog(item: CollectorItem, info: PublishAttemptInfo) {
  await safeSaveTaskLog({
    itemId: item.id,
    itemNumber: item.number,
    step: `publish:${info.platform}:attempt-${info.attempt}`,
    status: info.status === "started"
      ? "started"
      : info.status === "success"
        ? "success"
        : info.status === "retrying"
          ? "info"
          : "failed",
    message: `Attempt ${info.attempt}/${info.maxAttempts} ${info.status}${info.reason ? `: ${info.reason}` : ""}`,
  });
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
  item: CollectorItem,
  results: PublishResult[],
  heading = `#${item.number} publish completed`,
  qrNotifiedPlatforms = new Set<string>(),
) {
  if (!item.telegramChatId) {
    return;
  }

  const lines = results.map((result) => {
    const suffix = result.publishStatus ? ` (${result.publishStatus})` : "";
    return `${result.platform}${suffix}: ${result.postUrl}`;
  });

  try {
    await sendTelegramMessage(telegramTarget(item), [heading, ...lines].join("\n"));
    for (const result of results) {
      if (result.qrScreenshot && !qrNotifiedPlatforms.has(result.platform)) {
        await sendTelegramPhoto(telegramTarget(item), result.qrScreenshot, `#${item.number} 微信发布二维码（发布已确认）`);
      }
    }
    await safeSaveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "telegram-callback",
      status: "success",
      message: `Sent publish callback for #${item.number}`,
    });
  } catch (error) {
    await safeSaveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "telegram-callback",
      status: "failed",
      message: error instanceof Error ? error.message : "Telegram callback failed",
    });
    throw error;
  }
}

async function notifyTelegramPublishEvent(
  item: CollectorItem,
  event: Extract<PublishLifecycleEvent, { type: "wechat-qr-ready" }>,
) {
  if (!item.telegramChatId) return false;
  try {
    await sendTelegramPhoto(
      telegramTarget(item),
      event.qrScreenshot,
      `#${item.number} 微信发布二维码。请在约 ${event.validForMinutes} 分钟内扫码并完成管理员确认；系统会保持浏览器打开并等待确认结果。`,
    );
    await safeSaveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "publish:wechat-qr",
      status: "success",
      message: `QR sent to Telegram; waiting for confirmation until ${event.expiresAt}`,
    });
    return true;
  } catch (error) {
    await safeSaveTaskLog({
      itemId: item.id,
      itemNumber: item.number,
      step: "publish:wechat-qr",
      status: "failed",
      message: error instanceof Error ? error.message : "Telegram QR callback failed",
    });
    return false;
  }
}

function telegramTarget(item: CollectorItem) {
  return { botKey: item.telegramBotKey, botId: item.telegramBotId, chatId: item.telegramChatId };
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

async function safeSaveTaskLog(input: Parameters<typeof saveTaskLog>[0]) {
  await saveTaskLog(input).catch(() => undefined);
}
