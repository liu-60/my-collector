import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  orderPublishPlatforms as orderPlatformIds,
  platformDefinitions,
  platformIdSchema,
  type PlatformId,
} from "./platforms";
import { getRedisClient } from "./redis";

const CONFIG_KEY = "collector:config";

export const supportedPublishPlatforms = orderPlatformIds(platformDefinitions.map(({ id }) => id)).map((id) => {
  const definition = platformDefinitions.find((platform) => platform.id === id)!;
  return { value: definition.id, label: definition.label };
});

const supportedPublishPlatformValues = new Set<PlatformId>(supportedPublishPlatforms.map((platform) => platform.value));

export const appConfigSchema = z.object({
  llmApiBaseUrl: z.string().url(),
  llmModel: z.string().min(1),
  llmApiKey: z.string().default(""),
  imageApiBaseUrl: z.string().url(),
  imageModel: z.string().min(1),
  imageApiKey: z.string().default(""),
  imageGenerationEnabled: z.boolean(),
  autoPublishEnabled: z.boolean(),
  publishPlatform: z.string().min(1),
  publishPlatforms: z.array(z.string()).min(1),
  contentFactoryDir: z.string().min(1),
});

export const publicAppConfigSchema = appConfigSchema.omit({
  llmApiKey: true,
  imageApiKey: true,
}).extend({
  llmApiKeyConfigured: z.boolean(),
  imageApiKeyConfigured: z.boolean(),
});

export type AppConfig = z.infer<typeof appConfigSchema>;
export type PublicAppConfig = z.infer<typeof publicAppConfigSchema>;

export async function getAppConfig(): Promise<AppConfig> {
  const redis = await getRedisClient();
  const saved = await redis.get(CONFIG_KEY);
  const parsed = saved ? JSON.parse(saved) : {};
  const config = appConfigSchema.parse({ ...defaultConfig(), ...parsed });
  const orderedPlatforms = orderPublishPlatforms(config.publishPlatforms);
  const publishPlatforms = orderedPlatforms.length ? orderedPlatforms : ["wechat"];
  return {
    ...config,
    publishPlatform: publishPlatforms[0],
    publishPlatforms,
  };
}

export async function getPublicAppConfig(): Promise<PublicAppConfig> {
  const config = await getAppConfig();
  return publicAppConfigSchema.parse({
    llmApiBaseUrl: config.llmApiBaseUrl,
    llmModel: config.llmModel,
    imageApiBaseUrl: config.imageApiBaseUrl,
    imageModel: config.imageModel,
    imageGenerationEnabled: config.imageGenerationEnabled,
    autoPublishEnabled: config.autoPublishEnabled,
    publishPlatform: config.publishPlatform,
    publishPlatforms: config.publishPlatforms,
    contentFactoryDir: config.contentFactoryDir,
    llmApiKeyConfigured: Boolean(config.llmApiKey),
    imageApiKeyConfigured: Boolean(config.imageApiKey),
  });
}

export async function updateAppConfig(input: Partial<AppConfig>) {
  const current = await getAppConfig();
  const next = appConfigSchema.parse({
    ...current,
    ...normalizePublishPlatformsForTest(input),
    ...stripEmptySecret(input, "llmApiKey"),
    ...stripEmptySecret(input, "imageApiKey"),
  });
  const redis = await getRedisClient();
  await redis.set(CONFIG_KEY, JSON.stringify(next));
  return next;
}

export function normalizePublishPlatformsForTest(input: Partial<AppConfig>) {
  if (!("publishPlatforms" in input) && !("publishPlatform" in input)) {
    return input;
  }

  const publishPlatforms = Array.isArray(input.publishPlatforms)
    ? input.publishPlatforms
    : input.publishPlatform
      ? [input.publishPlatform]
      : [];
  const filtered = orderPublishPlatforms(
    publishPlatforms.filter((platform): platform is PlatformId => supportedPublishPlatformValues.has(platform as PlatformId)),
  );

  return {
    ...input,
    publishPlatforms: filtered.length ? filtered : ["wechat"],
    publishPlatform: filtered[0] || input.publishPlatform || "wechat",
  };
}

function stripEmptySecret(input: Partial<AppConfig>, key: "llmApiKey" | "imageApiKey") {
  if (!(key in input)) {
    return input;
  }

  const value = input[key];

  if (!value || value === "********") {
    const clone = { ...input };
    delete clone[key];
    return clone;
  }

  return input;
}

function defaultConfig(): AppConfig {
  const publishPlatforms = parsePublishPlatforms(process.env.PUBLISH_PLATFORMS || process.env.PUBLISH_PLATFORM);
  const localContentFactory = path.resolve(process.cwd(), "content-factory");
  const siblingContentFactory = path.resolve(process.cwd(), "..", "content-factory");
  const contentFactoryDir =
    process.env.CONTENT_FACTORY_DIR ||
    (pathExists(localContentFactory) ? localContentFactory : siblingContentFactory);

  return {
    llmApiBaseUrl: process.env.DEEPSEEK_API_BASE_URL || "https://eaichat.ctyun.cn/ai/platform/v2/cp",
    llmModel: process.env.DEEPSEEK_MODEL || "DeepSeek-V4",
    llmApiKey: process.env.DEEPSEEK_API_KEY || "",
    imageApiBaseUrl: process.env.IMAGE_API_BASE_URL || "https://api.x6m6x.com/v1",
    imageModel: process.env.IMAGE_MODEL || "gpt-image-2",
    imageApiKey: process.env.IMAGE_API_KEY || "",
    imageGenerationEnabled: process.env.IMAGE_GENERATION_ENABLED !== "false",
    autoPublishEnabled: process.env.AUTO_PUBLISH_ENABLED !== "false",
    publishPlatform: publishPlatforms[0],
    publishPlatforms,
    contentFactoryDir,
  };
}

function parsePublishPlatforms(value = "") {
  const parsed = value
    .split(",")
    .map((platform) => platform.trim())
    .filter((platform): platform is PlatformId => supportedPublishPlatformValues.has(platform as PlatformId));

  return orderPublishPlatforms(parsed.length ? parsed : ["wechat", "toutiao", "baijiahao"]);
}

export function orderPublishPlatforms(platforms: string[]) {
  const supported = platforms.flatMap((platform) => {
    const parsed = platformIdSchema.safeParse(platform);
    return parsed.success ? [parsed.data] : [];
  });
  return orderPlatformIds(supported);
}

function pathExists(value: string) {
  return existsSync(value);
}
