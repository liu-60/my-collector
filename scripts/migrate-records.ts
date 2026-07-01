import "dotenv/config";
import { config } from "dotenv";
import { getRedisClient } from "../src/lib/redis";

config({ path: ".env.local", override: true });

const INDEX_KEY = "collector:items:index";
const ITEM_KEY_PREFIX = "collector:items:";
const SEQUENCE_KEY = "collector:items:next-number";
const SEQUENCE_INDEX_KEY = "collector:items:sequence-index";

const redis = await getRedisClient();
const ids = await redis.zRange(INDEX_KEY, 0, -1);
const records = [];

for (const id of ids) {
  const raw = await redis.get(`${ITEM_KEY_PREFIX}${id}`);

  if (!raw) {
    continue;
  }

  records.push({ id, item: JSON.parse(raw) as Record<string, unknown> });
}

records.sort((a, b) => {
  const left = Date.parse(String(a.item.collectedAt ?? ""));
  const right = Date.parse(String(b.item.collectedAt ?? ""));
  return left - right;
});

let maxNumber = 0;
const used = new Set<number>();

await redis.del(SEQUENCE_INDEX_KEY);

for (const record of records) {
  const currentNumber = Number(record.item.number);
  let number = Number.isInteger(currentNumber) && currentNumber > 0 && !used.has(currentNumber) ? currentNumber : 0;

  if (number === 0) {
    number = maxNumber + 1;
  }

  used.add(number);
  maxNumber = Math.max(maxNumber, number);
  record.item.number = number;
  await redis.set(`${ITEM_KEY_PREFIX}${record.id}`, JSON.stringify(record.item));
  await redis.zAdd(SEQUENCE_INDEX_KEY, { score: number, value: record.id });
}

await redis.set(SEQUENCE_KEY, String(maxNumber));
console.log(JSON.stringify({ migrated: records.length, maxNumber }, null, 2));
await redis.close();
