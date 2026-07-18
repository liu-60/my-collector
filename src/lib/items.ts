import crypto from "node:crypto";
import { acquireDataLock, maintainDataLock, releaseDataLock } from "./automation-lock";
import { detectSource } from "./source";
import type { PersonaId } from "./personas";
import type { PlatformId } from "./platforms";
import { collectorItemSchema, type CollectorItem } from "./types";

const INDEX_KEY = "collector:items:index";
const ITEM_KEY_PREFIX = "collector:items:";
const SEQUENCE_KEY = "collector:items:next-number";
const SEQUENCE_INDEX_KEY = "collector:items:sequence-index";
const NUMBER_LOCK_KEY = "collector:items:number-lock";

export type NewCollectorItemInput = {
  id?: string;
  url: string;
  telegramMessageId: number;
  telegramChatId: number;
  telegramBotKey?: string;
  telegramBotId?: number;
  telegramBotUsername?: string;
  telegramUpdateId?: number;
  targetPublishPlatforms?: PlatformId[];
  personaId?: PersonaId;
  collectedAt?: Date;
};

export function createCollectorItem(input: NewCollectorItemInput): CollectorItem {
  const collectedAt = input.collectedAt ?? new Date();

  return collectorItemSchema.parse({
    id: input.id ?? crypto.randomUUID(),
    number: 1,
    url: input.url,
    source: detectSource(input.url),
    collectedAt: collectedAt.toISOString(),
    status: "unprocessed",
    artifactUrl: "",
    telegramMessageId: input.telegramMessageId,
    telegramChatId: input.telegramChatId,
    telegramBotKey: input.telegramBotKey,
    telegramBotId: input.telegramBotId,
    telegramBotUsername: input.telegramBotUsername,
    telegramUpdateId: input.telegramUpdateId,
    targetPublishPlatforms: input.targetPublishPlatforms,
    personaId: input.personaId,
  });
}

export function telegramCollectorItemId(botId: number, updateId: number, urlIndex: number) {
  if (![botId, updateId, urlIndex].every(Number.isSafeInteger) || botId <= 0 || updateId < 0 || urlIndex < 0) {
    throw new Error("Telegram item identity requires a positive bot id and non-negative update/index values.");
  }
  const digest = crypto.createHash("sha256").update(`${botId}:${updateId}:${urlIndex}`).digest("hex").slice(0, 32);
  return `telegram-${digest}`;
}

export async function saveCollectorItems(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  items: CollectorItem[],
) {
  if (items.length === 0) {
    return [];
  }

  const dataLockToken = await acquireDataLock(redis);
  if (!dataLockToken) throw new Error("Collector data is being maintained; retry item ingestion.");
  const stopDataHeartbeat = maintainDataLock(redis, dataLockToken);

  try {
    return await saveCollectorItemsWithLock(redis, items);
  } finally {
    stopDataHeartbeat();
    await releaseDataLock(redis, dataLockToken);
  }
}

async function saveCollectorItemsWithLock(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  items: CollectorItem[],
) {
  const uniqueItems = Array.from(new Map(items.map((item) => [item.id, item])).values());
  const storedValues = await redis.mGet(uniqueItems.map((item) => `${ITEM_KEY_PREFIX}${item.id}`));
  const { existingItems, newItems } = classifyCollectorItemsForSave(uniqueItems, storedValues);

  const numberedItems = await assignNextNumbers(redis, newItems);
  const multi = redis.multi();

  for (const item of numberedItems) {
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

  if (numberedItems.length > 0) await multi.exec();
  const savedById = new Map([...existingItems, ...numberedItems.map((item) => [item.id, item] as const)]);
  return items.map((item) => savedById.get(item.id) ?? item);
}

export function classifyCollectorItemsForSave(items: CollectorItem[], storedValues: Array<string | null>) {
  if (items.length !== storedValues.length) {
    throw new Error("Stored collector item lookup count does not match the save batch.");
  }
  const existingItems = new Map<string, CollectorItem>();
  const newItems: CollectorItem[] = [];
  items.forEach((item, index) => {
    const stored = storedValues[index];
    if (stored) existingItems.set(item.id, collectorItemSchema.parse(JSON.parse(stored)));
    else newItems.push(item);
  });
  return { existingItems, newItems };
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

export async function clearCollectorItems(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
) {
  const multi = redis.multi();
  const count = await queueClearCollectorItems(redis, multi);
  await multi.exec();
  return count;
}

export async function queueClearCollectorItems(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  multi: ReturnType<Awaited<ReturnType<typeof import("./redis").getRedisClient>>["multi"]>,
) {
  const ids = await redis.zRange(INDEX_KEY, 0, -1);
  for (const id of ids) {
    multi.del(`${ITEM_KEY_PREFIX}${id}`);
  }
  multi.del(INDEX_KEY);
  multi.del(SEQUENCE_INDEX_KEY);
  multi.del(SEQUENCE_KEY);
  return ids.length;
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

async function assignNextNumbers(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  items: CollectorItem[],
) {
  if (items.length === 0) return [];
  const lockToken = crypto.randomUUID();
  await acquireNumberLock(redis, lockToken);

  try {
    let next = (await getNextNumberBase(redis)) + 1;
    const numberedItems = items.map((item) => collectorItemSchema.parse({ ...item, number: next++ }));
    await redis.set(SEQUENCE_KEY, String(next - 1));
    return numberedItems;
  } finally {
    await redis.eval(
      `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`,
      {
        keys: [NUMBER_LOCK_KEY],
        arguments: [lockToken],
      },
    );
  }
}

async function getNextNumberBase(redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>) {
  const storedSequence = Number(await redis.get(SEQUENCE_KEY));
  const maxStoredNumber = await getMaxStoredNumber(redis);
  return Math.max(Number.isFinite(storedSequence) ? storedSequence : 0, maxStoredNumber);
}

async function getMaxStoredNumber(redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>) {
  const ids = await redis.zRange(INDEX_KEY, 0, -1);
  let max = 0;

  for (const id of ids) {
    const value = await redis.get(`${ITEM_KEY_PREFIX}${id}`);

    if (!value) {
      continue;
    }

    const parsed = collectorItemSchema.safeParse(JSON.parse(value));

    if (parsed.success) {
      max = Math.max(max, parsed.data.number);
    }
  }

  return max;
}

async function acquireNumberLock(
  redis: Awaited<ReturnType<typeof import("./redis").getRedisClient>>,
  lockToken: string,
) {
  const deadline = Date.now() + 10_000;

  while (Date.now() < deadline) {
    const result = await redis.set(NUMBER_LOCK_KEY, lockToken, {
      NX: true,
      PX: 10_000,
    });

    if (result === "OK") {
      return;
    }

    await sleep(100);
  }

  throw new Error("编号生成锁获取超时。");
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function requiredRedisValue(value: string | null) {
  if (value === null) {
    throw new Error("Collector item index points to a missing Redis value.");
  }

  return value;
}
