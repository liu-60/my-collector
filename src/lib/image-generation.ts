import fs from "node:fs/promises";
import path from "node:path";
import { getAppConfig } from "./app-config";
import type { PlatformId } from "./platforms";
import { systemDownloadFile, systemPostJson } from "./system-http";

type ImageGenerationResponse = {
  data?: Array<{
    b64_json?: string;
    url?: string;
  }>;
};

export type CoverImageOptions = {
  platform?: PlatformId;
};

export function resolveCoverImageSpec(platform?: PlatformId) {
  if (platform === "xiaohongshu") {
    return { size: "1024x1536", orientation: "portrait" as const };
  }
  return { size: "1536x1024", orientation: "landscape" as const };
}

export function buildCoverImagePrompt(prompt: string, platform?: PlatformId) {
  const spec = resolveCoverImageSpec(platform);
  const direction = spec.orientation === "landscape"
    ? "横版 3:2 文章封面，主体居中并在左右保留安全边距，构图清晰、适合信息流展示；不含文字、水印、Logo 或拼贴边框。"
    : "竖版 2:3 图文首图，主体清晰、上方留出标题安全区域；不含文字、水印、Logo 或拼贴边框。";
  return `${prompt.trim()}\n\n画面规格：${direction}`;
}

export async function generateImageToDir(prompt: string, outputDir: string, options: CoverImageOptions = {}) {
  const config = await getAppConfig();

  if (!config.imageGenerationEnabled) {
    return "";
  }

  if (!config.imageApiKey) {
    throw new Error("Image API key is not configured.");
  }

  await fs.mkdir(outputDir, { recursive: true });
  const apiBase = config.imageApiBaseUrl.replace(/\/$/, "");
  const spec = resolveCoverImageSpec(options.platform);
  const response = await postImageGenerationWithRetry(apiBase, config.imageApiKey, {
    model: config.imageModel,
    prompt: buildCoverImagePrompt(prompt, options.platform),
    n: 1,
    size: spec.size,
    response_format: "b64_json",
  });

  const image = response.data?.[0];
  const outputPath = path.join(outputDir, "generated-cover.png");

  if (image?.b64_json) {
    await fs.writeFile(outputPath, Buffer.from(image.b64_json, "base64"));
    return outputPath;
  }

  if (image?.url) {
    await systemDownloadFile(image.url, outputPath);
    return outputPath;
  }

  throw new Error("Image generation response did not contain an image.");
}

async function postImageGenerationWithRetry(
  apiBase: string,
  apiKey: string,
  body: {
    model: string;
    prompt: string;
    n: number;
    size: string;
    response_format: string;
  },
) {
  const attempts = 2;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await systemPostJson<ImageGenerationResponse>(
        `${apiBase}/images/generations`,
        {
          Authorization: `Bearer ${apiKey}`,
        },
        body,
      );
    } catch (error) {
      if (attempt === attempts) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Image generation failed after ${attempts} attempts: ${message}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }

  throw new Error("Image generation retry loop ended unexpectedly.");
}
