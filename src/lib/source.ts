import type { PlatformSource } from "./types";

const X_HOSTS = new Set(["x.com", "www.x.com", "twitter.com", "www.twitter.com"]);
const WECHAT_HOSTS = new Set(["mp.weixin.qq.com", "weixin.qq.com", "www.wechat.com", "wechat.com"]);

export function detectSource(url: string): PlatformSource {
  const hostname = new URL(url).hostname.toLowerCase();

  if (X_HOSTS.has(hostname)) {
    return "x";
  }

  if (WECHAT_HOSTS.has(hostname)) {
    return "wechat";
  }

  return "third_party";
}

export function sourceLabel(source: PlatformSource): string {
  const labels: Record<PlatformSource, string> = {
    x: "X",
    wechat: "微信公众号",
    third_party: "第三方网站",
  };

  return labels[source];
}
