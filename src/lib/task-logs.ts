import crypto from "node:crypto";
import { getRedisClient } from "./redis";

const TASK_LOG_INDEX_KEY = "collector:task-logs:index";
const TASK_LOG_KEY_PREFIX = "collector:task-logs:";
const MAX_TASK_LOGS = 500;

export type TaskLogStatus = "started" | "success" | "failed" | "info";

export type TaskLogEntry = {
  id: string;
  step: string;
  status: TaskLogStatus;
  message: string;
  createdAt: string;
  itemId?: string;
  itemNumber?: number;
  details?: string;
};

export type TaskLogFilter = {
  limit?: number;
  itemId?: string;
  itemNumber?: number;
  step?: string;
  status?: TaskLogStatus;
};

export async function saveTaskLog(input: Omit<TaskLogEntry, "id" | "createdAt"> & { createdAt?: string }) {
  const redis = await getRedisClient();
  const entry: TaskLogEntry = {
    id: crypto.randomUUID(),
    createdAt: input.createdAt ?? new Date().toISOString(),
    ...input,
  };
  const score = new Date(entry.createdAt).getTime();
  await redis.set(`${TASK_LOG_KEY_PREFIX}${entry.id}`, JSON.stringify(entry));
  await redis.zAdd(TASK_LOG_INDEX_KEY, { score, value: entry.id });
  await trimTaskLogs(redis);
  return entry;
}

export async function listTaskLogs(filterOrLimit: TaskLogFilter | number = {}) {
  const filter: TaskLogFilter = typeof filterOrLimit === "number" ? { limit: filterOrLimit } : filterOrLimit;
  const limit = clampLimit(filter.limit ?? 100);
  const scanLimit = filter.itemId || filter.itemNumber || filter.step || filter.status
    ? Math.max(limit * 5, 200)
    : limit;
  const redis = await getRedisClient();
  const ids = await redis.zRange(TASK_LOG_INDEX_KEY, 0, scanLimit - 1, { REV: true });
  if (!ids.length) return [];
  const values = await redis.mGet(ids.map((id) => `${TASK_LOG_KEY_PREFIX}${id}`));

  return values
    .filter((value): value is string => Boolean(value))
    .map((value) => JSON.parse(value) as TaskLogEntry)
    .filter((entry) => matchesFilter(entry, filter))
    .slice(0, limit);
}

export async function clearTaskLogs() {
  const redis = await getRedisClient();
  const multi = redis.multi();
  const count = await queueClearTaskLogs(redis, multi);
  await multi.exec();
  return count;
}

export async function queueClearTaskLogs(
  redis: Awaited<ReturnType<typeof getRedisClient>>,
  multi: ReturnType<Awaited<ReturnType<typeof getRedisClient>>["multi"]>,
) {
  const ids = await redis.zRange(TASK_LOG_INDEX_KEY, 0, -1);
  for (const id of ids) {
    multi.del(`${TASK_LOG_KEY_PREFIX}${id}`);
  }
  multi.del(TASK_LOG_INDEX_KEY);
  return ids.length;
}

function matchesFilter(entry: TaskLogEntry, filter: TaskLogFilter) {
  if (filter.itemId && entry.itemId !== filter.itemId) return false;
  if (filter.itemNumber && entry.itemNumber !== filter.itemNumber) return false;
  if (filter.step && entry.step !== filter.step) return false;
  if (filter.status && entry.status !== filter.status) return false;
  return true;
}

async function trimTaskLogs(redis: Awaited<ReturnType<typeof getRedisClient>>) {
  const total = await redis.zCard(TASK_LOG_INDEX_KEY);
  if (total <= MAX_TASK_LOGS) return;
  const staleIds = await redis.zRange(TASK_LOG_INDEX_KEY, 0, total - MAX_TASK_LOGS - 1);
  if (!staleIds.length) return;
  const multi = redis.multi();
  for (const staleId of staleIds) {
    multi.del(`${TASK_LOG_KEY_PREFIX}${staleId}`);
    multi.zRem(TASK_LOG_INDEX_KEY, staleId);
  }
  await multi.exec();
}

function clampLimit(value: number) {
  return Number.isFinite(value) ? Math.min(Math.max(Math.trunc(value), 1), MAX_TASK_LOGS) : 100;
}
