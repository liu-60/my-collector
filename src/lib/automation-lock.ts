import crypto from "node:crypto";
import type { getRedisClient } from "./redis";

const AUTOMATION_LOCK_KEY = "collector:automation:lock";
const PUBLISH_LOCK_KEY = "collector:publish:lock";
const DATA_LOCK_KEY = "collector:data:lock";
const AUTOMATION_LOCK_TTL_MS = 30 * 60 * 1000;
const AUTOMATION_LOCK_REFRESH_MS = 10 * 1000;

type RedisClient = Awaited<ReturnType<typeof getRedisClient>>;

export async function acquireAutomationLock(redis: RedisClient) {
  return acquireLock(redis, AUTOMATION_LOCK_KEY);
}

export async function acquirePublishLock(redis: RedisClient) {
  return acquireLock(redis, PUBLISH_LOCK_KEY);
}

export async function acquireDataLock(redis: RedisClient) {
  return acquireLock(redis, DATA_LOCK_KEY);
}

async function acquireLock(redis: RedisClient, key: string) {
  const token = crypto.randomUUID();
  const result = await redis.set(key, token, {
    NX: true,
    PX: AUTOMATION_LOCK_TTL_MS,
  });
  return result === "OK" ? token : null;
}

export async function releaseAutomationLock(redis: RedisClient, token: string) {
  await releaseLock(redis, AUTOMATION_LOCK_KEY, token);
}

export async function releasePublishLock(redis: RedisClient, token: string) {
  await releaseLock(redis, PUBLISH_LOCK_KEY, token);
}

export async function releaseDataLock(redis: RedisClient, token: string) {
  await releaseLock(redis, DATA_LOCK_KEY, token);
}

async function releaseLock(redis: RedisClient, key: string, token: string) {
  await redis.eval(
    `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`,
    {
      keys: [key],
      arguments: [token],
    },
  );
}

export function maintainAutomationLock(redis: RedisClient, token: string) {
  return maintainLock(redis, AUTOMATION_LOCK_KEY, token, "automation");
}

export function maintainPublishLock(redis: RedisClient, token: string) {
  return maintainLock(redis, PUBLISH_LOCK_KEY, token, "publish");
}

export function maintainDataLock(redis: RedisClient, token: string) {
  return maintainLock(redis, DATA_LOCK_KEY, token, "data");
}

function maintainLock(redis: RedisClient, key: string, token: string, label: string) {
  const timer = setInterval(() => {
    void redis.eval(
      `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0
`,
      {
        keys: [key],
        arguments: [token, String(AUTOMATION_LOCK_TTL_MS)],
      },
    ).catch((error) => console.error(`Failed to refresh ${label} lock`, error));
  }, AUTOMATION_LOCK_REFRESH_MS);
  timer.unref();
  return () => clearInterval(timer);
}
