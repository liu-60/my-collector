import { z } from "zod";

export const itemStatusSchema = z.enum([
  "unprocessed",
  "processing",
  "completed",
  "pending_publish",
  "failed",
]);

export const sourceSchema = z.enum(["x", "wechat", "third_party"]);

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
  errorMessage: z.string().default(""),
  telegramMessageId: z.number(),
  telegramChatId: z.number(),
});

export type ItemStatus = z.infer<typeof itemStatusSchema>;
export type PlatformSource = z.infer<typeof sourceSchema>;
export type CollectorItem = z.infer<typeof collectorItemSchema>;
