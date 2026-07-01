import { createClient } from "redis";

const globalForRedis = globalThis as unknown as {
  redisClient?: ReturnType<typeof createClient>;
  redisConnecting?: Promise<ReturnType<typeof createClient>>;
};

export async function getRedisClient() {
  if (!globalForRedis.redisClient) {
    const redisUrl = process.env.REDIS_URL;

    if (!redisUrl) {
      throw new Error("REDIS_URL is required.");
    }

    globalForRedis.redisClient = createClient({ url: redisUrl });
    globalForRedis.redisClient.on("error", (error) => {
      console.error("Redis client error:", error);
    });
  }

  if (!globalForRedis.redisClient.isOpen) {
    globalForRedis.redisConnecting ??= globalForRedis.redisClient.connect();
    await globalForRedis.redisConnecting;
    globalForRedis.redisConnecting = undefined;
  }

  return globalForRedis.redisClient;
}
