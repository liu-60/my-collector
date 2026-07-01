import { z } from "zod";

export const itemStatusSchema = z.enum(["unprocessed", "processing", "completed"]);

export const sourceSchema = z.enum(["x", "wechat", "third_party"]);

export const collectorItemSchema = z.object({
  id: z.string(),
  url: z.string().url(),
  source: sourceSchema,
  collectedAt: z.string().datetime(),
  status: itemStatusSchema,
  artifactUrl: z.string(),
  telegramMessageId: z.number(),
  telegramChatId: z.number(),
});

export type ItemStatus = z.infer<typeof itemStatusSchema>;
export type PlatformSource = z.infer<typeof sourceSchema>;
export type CollectorItem = z.infer<typeof collectorItemSchema>;
