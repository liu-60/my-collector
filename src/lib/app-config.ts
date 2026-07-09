import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { getRedisClient } from "./redis";

const CONFIG_KEY = "collector:config";

export const supportedPublishPlatforms = [
  { value: "wechat", label: "微信公众号" },
  { value: "toutiao", label: "头条号" },
  { value: "baijiahao", label: "百家号" },
] as const;

const supportedPublishPlatformValues = supportedPublishPlatforms.map((platform) => platform.value) as readonly string[];
const wechatPublishPlatforms = new Set(["wechat", "weixin"]);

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
  const publishPlatforms = orderPublishPlatforms(config.publishPlatforms);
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
    ...normalizePublishPlatforms(input),
    ...stripEmptySecret(input, "llmApiKey"),
    ...stripEmptySecret(input, "imageApiKey"),
  });
  const redis = await getRedisClient();
  await redis.set(CONFIG_KEY, JSON.stringify(next));
  return next;
}

function normalizePublishPlatforms(input: Partial<AppConfig>) {
  if (!("publishPlatforms" in input) && !("publishPlatform" in input)) {
    return input;
  }

  const publishPlatforms = Array.isArray(input.publishPlatforms)
    ? input.publishPlatforms
    : input.publishPlatform
      ? [input.publishPlatform]
      : [];
  const filtered = orderPublishPlatforms(
    publishPlatforms.filter((platform) => supportedPublishPlatformValues.includes(platform)),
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
    .filter((platform) => supportedPublishPlatformValues.includes(platform));

  return orderPublishPlatforms(parsed.length ? parsed : ["wechat", "toutiao", "baijiahao"]);
}

export function orderPublishPlatforms(platforms: string[]) {
  const seen = new Set<string>();
  const unique = platforms.filter((platform) => {
    if (seen.has(platform)) return false;
    seen.add(platform);
    return true;
  });
  const regular = unique.filter((platform) => !wechatPublishPlatforms.has(platform));
  const wechat = unique.filter((platform) => wechatPublishPlatforms.has(platform));
  return [...regular, ...wechat];
}

function pathExists(value: string) {
  return existsSync(value);
}
