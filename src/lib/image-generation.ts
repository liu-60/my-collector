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
  const response = await systemPostJson<ImageGenerationResponse>(
    `${apiBase}/images/generations`,
    {
      Authorization: `Bearer ${config.imageApiKey}`,
    },
    {
      model: config.imageModel,
      prompt,
      n: 1,
      size: "1024x1024",
      response_format: "b64_json",
    },
  );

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
