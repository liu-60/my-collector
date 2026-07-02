import fs from "node:fs/promises";
import path from "node:path";
import { getAppConfig } from "./app-config";
import { systemDownloadFile, systemPostJson } from "./system-http";

type ImageGenerationResponse = {
  data?: Array<{
    b64_json?: string;
    url?: string;
  }>;
};

export async function generateImageToDir(prompt: string, outputDir: string) {
  const config = await getAppConfig();

  if (!config.imageGenerationEnabled) {
    return "";
  }

  if (!config.imageApiKey) {
    throw new Error("Image API key is not configured.");
  }

  await fs.mkdir(outputDir, { recursive: true });
  const apiBase = config.imageApiBaseUrl.replace(/\/$/, "");
  const response = await postImageGenerationWithRetry(apiBase, config.imageApiKey, {
    model: config.imageModel,
    prompt,
    n: 1,
    size: "1024x1024",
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
