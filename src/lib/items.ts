import crypto from "node:crypto";
import { detectSource } from "./source";
import { collectorItemSchema, type CollectorItem } from "./types";

const INDEX_KEY = "collector:items:index";
const ITEM_KEY_PREFIX = "collector:items:";
const SEQUENCE_KEY = "collector:items:next-number";
const SEQUENCE_INDEX_KEY = "collector:items:sequence-index";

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
    number: 1,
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

  for (const rawItem of items) {
    const item = await assignNumber(redis, rawItem);
    multi.set(`${ITEM_KEY_PREFIX}${item.id}`, JSON.stringify(item));
    multi.zAdd(INDEX_KEY, {
      score: new Date(item.collectedAt).getTime(),
      value: item.id,
    });
    multi.zAdd(SEQUENCE_INDEX_KEY, {
      score: item.number,
      value: item.id,
    });
  }

  await multi.exec();
}

export async function getCollectorItem(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  id: string,
) {
  const value = await redis.get(`${ITEM_KEY_PREFIX}${id}`);

  if (!value) {
    return null;
  }

  return collectorItemSchema.parse(JSON.parse(value));
}

export async function updateCollectorItem(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  item: CollectorItem,
) {
  const parsed = collectorItemSchema.parse(item);
  await redis.set(`${ITEM_KEY_PREFIX}${parsed.id}`, JSON.stringify(parsed));
  await redis.zAdd(INDEX_KEY, {
    score: new Date(parsed.collectedAt).getTime(),
    value: parsed.id,
  });
  await redis.zAdd(SEQUENCE_INDEX_KEY, {
    score: parsed.number,
    value: parsed.id,
  });
}

export async function deleteCollectorItem(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  id: string,
) {
  await redis.del(`${ITEM_KEY_PREFIX}${id}`);
  await redis.zRem(INDEX_KEY, id);
  await redis.zRem(SEQUENCE_INDEX_KEY, id);
}

export async function nextProcessableItem(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
) {
  const ids = await redis.zRange(SEQUENCE_INDEX_KEY, 0, -1);

  for (const id of ids) {
    const item = await getCollectorItem(redis, id);

    if (item?.status === "unprocessed") {
      return item;
    }
  }

  return null;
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

async function assignNumber(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  item: CollectorItem,
) {
  if (item.number > 1) {
    return item;
  }

  const number = await redis.incr(SEQUENCE_KEY);
  return collectorItemSchema.parse({ ...item, number });
}

function requiredRedisValue(value: string | null) {
  if (value === null) {
    throw new Error("Collector item index points to a missing Redis value.");
  }

  return value;
}
