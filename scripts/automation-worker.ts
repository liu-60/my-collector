import "dotenv/config";
import { config } from "dotenv";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { captureUrlToOld } from "../src/lib/content";
import { getCollectorItem, nextProcessableItem, updateCollectorItem, saveCollectorItems } from "../src/lib/items";
import { generateArticleWithDeepSeek } from "../src/lib/llm";
import { newDir, oldDir } from "../src/lib/paths";
import { hasPublishReadyAssets } from "../src/lib/publication";
import { getPrompt } from "../src/lib/prompt";
import { getRedisClient } from "../src/lib/redis";
import { createCollectorItem } from "../src/lib/items";

config({ path: ".env.local", override: true });

const once = process.argv.includes("--once");
const selfTest = process.argv.includes("--self-test");

async function main() {
  if (selfTest) {
    const item = await createSelfTestItem();
    await processItem(item);
    return;
  }

  while (true) {
    const processed = await processNext();

    if (once) {
      return;
    }

    if (!processed) {
      await sleep(5000);
    }
  }
}

async function processNext() {
  const redis = await getRedisClient();
  const item = await nextProcessableItem(redis);

  if (!item) {
    return false;
  }

  await processItem(item);
  return true;
}

async function processItem(item: Awaited<ReturnType<typeof nextProcessableItem>>) {
  if (!item) {
    return;
  }

  const redis = await getRedisClient();
  console.log(`Processing #${item.number}: ${item.url}`);
  await updateCollectorItem(redis, { ...item, status: "processing", errorMessage: "" });

  try {
    const itemOldDir = oldDir(item.number);
    const itemNewDir = newDir(item.number);
    const captured = await captureUrlToOld(item.url, itemOldDir);
    const prompt = await getPrompt();
    const generated = await generateArticleWithDeepSeek({
      sourceMarkdown: captured.markdown,
      prompt,
      newDir: itemNewDir,
    });

    let updated = await getCollectorItem(redis, item.id);

    if (!updated) {
      throw new Error(`记录已不存在：${item.id}`);
    }

    updated = {
      ...updated,
      status: "completed",
      artifactUrl: path.dirname(itemNewDir),
      oldDir: itemOldDir,
      newDir: itemNewDir,
      oldMarkdownPath: captured.markdownPath,
      newMarkdownPath: generated.markdownPath,
      imagePrompt: generated.imagePrompt,
      errorMessage: "",
    };

    if (selfTest) {
      await writeRandomPng(path.join(itemNewDir, "self-test-cover.png"));
    }

    if (await hasPublishReadyAssets(updated)) {
      updated = { ...updated, status: "pending_publish" };
    }

    await updateCollectorItem(redis, updated);
    console.log(`Done #${item.number}: ${updated.status}`);
    return;
  } catch (error) {
    const latest = await getCollectorItem(redis, item.id);

    if (latest) {
      await updateCollectorItem(redis, {
        ...latest,
        status: "failed",
        errorMessage: error instanceof Error ? error.message : "自动化任务失败。",
      });
    }

    console.error(`Failed #${item.number}:`, error);
  }
}

async function createSelfTestItem() {
  const testDir = path.join(process.cwd(), ".self-test");
  await fs.mkdir(testDir, { recursive: true });
  const htmlPath = path.join(testDir, "source.html");
  await fs.writeFile(
    htmlPath,
    `<!doctype html><html><head><title>中国开发者与 AI 工具链信任</title></head><body><article><h1>中国开发者与 AI 工具链信任</h1><p>一次 AI 平台规则变化，让开发者重新审视工具链自主能力、模型生态和技术信任边界。</p><p>当平台掌握规则解释权，开发者需要更可控的基础设施和更透明的技术协作环境。</p></article></body></html>`,
    "utf8",
  );

  const redis = await getRedisClient();
  const item = createCollectorItem({
    url: pathToFileURL(htmlPath).toString(),
    telegramMessageId: 0,
    telegramChatId: 0,
  });
  await saveCollectorItems(redis, [item]);
  const saved = await getCollectorItem(redis, item.id);

  if (!saved) {
    throw new Error("自测记录创建失败。");
  }

  return saved;
}

async function writeRandomPng(outputPath: string) {
  const color = Buffer.from([Math.floor(Math.random() * 255), Math.floor(Math.random() * 255), Math.floor(Math.random() * 255)]);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYAAAAAMAAWgmWQ0AAAAASUVORK5CYII=",
    "base64",
  );
  color.copy(png, 41);
  await fs.writeFile(outputPath, png);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

try {
  await main();
} finally {
  if (once || selfTest) {
    const redis = await getRedisClient();
    await redis.close();
  }
}
