import { z } from "zod";
import { platformIdSchema } from "./platforms";

export const itemStatusSchema = z.enum([
  "unprocessed",
  "processing",
  "completed",
  "pending_publish",
  "publishing",
  "published",
  "failed",
]);

export const sourceSchema = z.enum(["x", "wechat", "third_party"]);

export const publishResultSchema = z.object({
  platform: z.string(),
  title: z.string().default(""),
  postUrl: z.string().min(1),
  publishStatus: z.string().default(""),
  qrScreenshot: z.string().default(""),
  publishedAt: z.string().datetime(),
});

const platformArtifactSchema = z.object({
  dir: z.string(),
  markdownPath: z.string().default(""),
  imagePrompt: z.string().default(""),
  coverImagePath: z.string().default(""),
  title: z.string().default(""),
  generationStatus: z.enum(["pending", "generated", "failed"]).default("pending"),
  publishStatus: z.string().default("not_started"),
  errorMessage: z.string().default(""),
});

export const collectorItemSchema = z.object({
  id: z.string(),
  number: z.number().int().positive().default(1),
  url: z.string().url(),
  source: sourceSchema,
  collectedAt: z.string().datetime(),
  status: itemStatusSchema,
  artifactUrl: z.string(),
  oldDir: z.string().default(""),
  newDir: z.string().default(""),
  oldMarkdownPath: z.string().default(""),
  newMarkdownPath: z.string().default(""),
  imagePrompt: z.string().default(""),
  generatedImagePath: z.string().default(""),
  platformArtifacts: z.partialRecord(platformIdSchema, platformArtifactSchema).default({}),
  publishUrl: z.string().default(""),
  publishPlatform: z.string().default(""),
  platformTitles: z.record(z.string(), z.string()).default({}),
  publishResults: z.array(publishResultSchema).default([]),
  publishedAt: z.string().default(""),
  errorMessage: z.string().default(""),
  telegramMessageId: z.number(),
  telegramChatId: z.number(),
});

export type ItemStatus = z.infer<typeof itemStatusSchema>;
export type PlatformSource = z.infer<typeof sourceSchema>;
export type PublishResult = z.infer<typeof publishResultSchema>;
export type PlatformArtifact = z.infer<typeof platformArtifactSchema>;
export type CollectorItem = z.infer<typeof collectorItemSchema>;
