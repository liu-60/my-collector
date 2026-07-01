import "dotenv/config";
import { config } from "dotenv";
import { drainAutomationQueue, processOneAutomationItem, runAutomationSelfTest } from "../src/lib/automation-runner";
import { getRedisClient } from "../src/lib/redis";

config({ path: ".env.local", override: true });

const once = process.argv.includes("--once");
const drain = process.argv.includes("--drain");
const selfTest = process.argv.includes("--self-test");

try {
  if (selfTest) {
    await runAutomationSelfTest();
  } else if (drain) {
    await drainAutomationQueue();
  } else if (once) {
    await processOneAutomationItem();
  } else {
    while (true) {
      await drainAutomationQueue();
      await sleep(5000);
    }
  }
} finally {
  if (once || drain || selfTest) {
    const redis = await getRedisClient();
    await redis.close();
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
