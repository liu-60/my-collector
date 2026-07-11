import { z } from "zod";

export const platformDefinitions = [
  { id: "wechat", label: "微信公众号", adapterAvailable: true },
  { id: "toutiao", label: "头条号", adapterAvailable: true },
  { id: "baijiahao", label: "百家号", adapterAvailable: true },
  { id: "xiaohongshu", label: "小红书", adapterAvailable: false },
  { id: "bilibili", label: "哔哩哔哩", adapterAvailable: false },
  { id: "x", label: "X（推特）", adapterAvailable: false },
] as const;

export const platformIdSchema = z.enum(["wechat", "toutiao", "baijiahao", "xiaohongshu", "bilibili", "x"]);

export type PlatformId = z.infer<typeof platformIdSchema>;

export function orderPublishPlatforms(platforms: PlatformId[]): PlatformId[] {
  const uniquePlatforms = Array.from(new Set(platforms));
  const platformsWithoutWechat = uniquePlatforms.filter((platform) => platform !== "wechat");
  return uniquePlatforms.includes("wechat") ? [...platformsWithoutWechat, "wechat"] : platformsWithoutWechat;
}

export function isPlatformAdapterAvailable(platform: PlatformId) {
  return platformDefinitions.some((definition) => definition.id === platform && definition.adapterAvailable);
}
