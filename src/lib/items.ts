import crypto from "node:crypto";
import { detectSource } from "./source";
import { collectorItemSchema, type CollectorItem } from "./types";

const INDEX_KEY = "collector:items:index";
const ITEM_KEY_PREFIX = "collector:items:";

export type NewCollectorItemInput = {
  url: string;
  telegramMessageId: number;
  telegramChatId: number;
  collectedAt?: Date;
};

export function createCollectorItem(input: NewCollectorItemInput): CollectorItem {
  const collectedAt = input.collectedAt ?? new Date();

  return collectorItemSchema.parse({
    id: crypto.randomUUID(),
    url: input.url,
    source: detectSource(input.url),
    collectedAt: collectedAt.toISOString(),
    status: "unprocessed",
    artifactUrl: "",
    telegramMessageId: input.telegramMessageId,
    telegramChatId: input.telegramChatId,
  });
}

export async function saveCollectorItems(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  items: CollectorItem[],
) {
  if (items.length === 0) {
    return;
  }

  const multi = redis.multi();

  for (const item of items) {
    multi.set(`${ITEM_KEY_PREFIX}${item.id}`, JSON.stringify(item));
    multi.zAdd(INDEX_KEY, {
      score: new Date(item.collectedAt).getTime(),
      value: item.id,
    });
  }

  await multi.exec();
}

export async function listCollectorItems(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  limit = 100,
) {
  const ids = await redis.zRange(INDEX_KEY, 0, limit - 1, { REV: true });

  if (ids.length === 0) {
    return [];
  }

  const values = await redis.mGet(ids.map((id) => `${ITEM_KEY_PREFIX}${id}`));

  return values.map((value) => collectorItemSchema.parse(JSON.parse(requiredRedisValue(value))));
}

function requiredRedisValue(value: string | null) {
  if (value === null) {
    throw new Error("Collector item index points to a missing Redis value.");
  }

  return value;
}
