import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { getAppConfig } from "../src/lib/app-config";
import { readProjectJsonFile } from "../src/lib/project-file-store";
import { resolveRoutingPublishPlatforms } from "../src/lib/routing-platforms";

dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), "..", ".env.local"), quiet: true });
const routing = await readProjectJsonFile("telegram-bot-routing.json");
const platforms = routing === null
  ? (await getAppConfig()).publishPlatforms
  : resolveRoutingPublishPlatforms(routing);
process.stdout.write(`${JSON.stringify(platforms)}\n`);
process.exit(0);
