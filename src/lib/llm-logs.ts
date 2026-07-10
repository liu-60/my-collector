import crypto from "node:crypto";
import { getRedisClient } from "./redis";

const LLM_LOG_INDEX_KEY = "collector:llm-logs:index";
const LLM_LOG_KEY_PREFIX = "collector:llm-logs:";
const MAX_LLM_LOGS = 200;

export type LlmLogMessage = {
  role: string;
  content: string;
};

export type LlmLogEntry = {
  id: string;
  purpose: string;
  model: string;
  temperature: number;
  status: "success" | "failed";
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  messages: LlmLogMessage[];
  responsePreview?: string;
  errorMessage?: string;
};

export async function saveLlmLog(input: Omit<LlmLogEntry, "id">) {
  const redis = await getRedisClient();
  const id = crypto.randomUUID();
  const entry: LlmLogEntry = { id, ...input };
  const score = new Date(entry.startedAt).getTime();
  await redis.set(`${LLM_LOG_KEY_PREFIX}${id}`, JSON.stringify(entry));
  await redis.zAdd(LLM_LOG_INDEX_KEY, { score, value: id });

  const total = await redis.zCard(LLM_LOG_INDEX_KEY);
  if (total > MAX_LLM_LOGS) {
    const staleIds = await redis.zRange(LLM_LOG_INDEX_KEY, 0, total - MAX_LLM_LOGS - 1);
    if (staleIds.length) {
      const multi = redis.multi();
      for (const staleId of staleIds) {
        multi.del(`${LLM_LOG_KEY_PREFIX}${staleId}`);
        multi.zRem(LLM_LOG_INDEX_KEY, staleId);
      }
      await multi.exec();
    }
  }

  return entry;
}

export async function listLlmLogs(limit = 100) {
  const redis = await getRedisClient();
  const ids = await redis.zRange(LLM_LOG_INDEX_KEY, 0, limit - 1, { REV: true });
  if (!ids.length) return [];
  const values = await redis.mGet(ids.map((id) => `${LLM_LOG_KEY_PREFIX}${id}`));
  return values
    .filter((value): value is string => Boolean(value))
    .map((value) => JSON.parse(value) as LlmLogEntry);
}

export async function clearLlmLogs() {
  const redis = await getRedisClient();
  const multi = redis.multi();
  const count = await queueClearLlmLogs(redis, multi);
  await multi.exec();
  return count;
}

export async function queueClearLlmLogs(
  redis: Awaited<ReturnType<typeof getRedisClient>>,
  multi: ReturnType<Awaited<ReturnType<typeof getRedisClient>>["multi"]>,
) {
  const ids = await redis.zRange(LLM_LOG_INDEX_KEY, 0, -1);
  for (const id of ids) {
    multi.del(`${LLM_LOG_KEY_PREFIX}${id}`);
  }
  multi.del(LLM_LOG_INDEX_KEY);
  return ids.length;
}
