import crypto from "node:crypto";
import { getRedisClient } from "./redis";

const KNOWLEDGE_KEY = "collector:publish-failure-knowledge";

export type PublishFailureKnowledge = {
  fingerprint: string;
  platform: string;
  normalizedError: string;
  resolutionHint: string;
  occurrences: number;
  attemptCount: number;
  submissionStarted: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  lastMessage: string;
  lastDetails: string;
};

export async function recordPublishFailureKnowledge(input: {
  platform: string;
  message: string;
  details?: string;
}) {
  const redis = await getRedisClient();
  const normalizedError = normalizeFailure(input.message);
  const fingerprint = crypto
    .createHash("sha256")
    .update(`${input.platform}:${normalizedError}`)
    .digest("hex")
    .slice(0, 16);
  const existingRaw = await redis.hGet(KNOWLEDGE_KEY, fingerprint);
  const existing = existingRaw ? JSON.parse(existingRaw) as PublishFailureKnowledge : null;
  const now = new Date().toISOString();
  const entry: PublishFailureKnowledge = {
    fingerprint,
    platform: input.platform,
    normalizedError,
    resolutionHint: resolutionHint(`${input.message}\n${input.details || ""}`),
    occurrences: (existing?.occurrences || 0) + 1,
    attemptCount: Math.max(1, [...input.message.matchAll(/attempt\s+\d+:/gi)].length),
    submissionStarted: /不可逆发布阶段|platform-submit-started|final publish confirmation clicked/i.test(`${input.message}\n${input.details || ""}`),
    firstSeenAt: existing?.firstSeenAt || now,
    lastSeenAt: now,
    lastMessage: input.message.slice(0, 4000),
    lastDetails: (input.details || "").slice(-12000),
  };
  await redis.hSet(KNOWLEDGE_KEY, fingerprint, JSON.stringify(entry));
  return entry;
}

export async function listPublishFailureKnowledge() {
  const redis = await getRedisClient();
  const values = Object.values(await redis.hGetAll(KNOWLEDGE_KEY));
  return values
    .map((value) => JSON.parse(value) as PublishFailureKnowledge)
    .sort((left, right) => right.lastSeenAt.localeCompare(left.lastSeenAt));
}

export function formatPublishFailureNotification(
  itemNumber: number,
  entries: Array<Pick<PublishFailureKnowledge, "platform" | "attemptCount" | "fingerprint" | "resolutionHint" | "lastDetails">>,
) {
  const lines = entries.flatMap((entry) => {
    const attempts = entry.attemptCount >= 3
      ? "首次执行和 2 次补偿均未成功"
      : `已尝试 ${entry.attemptCount} 次`;
    return [
      `${entry.platform}: ${attempts}；知识指纹 ${entry.fingerprint}`,
      `建议：${entry.resolutionHint}`,
      `证据：${summarizeEvidence(entry.lastDetails)}`,
    ];
  });
  return [`#${itemNumber} 自动发布失败`, ...lines].join("\n");
}

export function normalizeFailure(message: string) {
  return message
    .split(/\r?\n(?:Publish attempts|Retry decision):/i)[0]
    .replace(/https?:\/\/\S+/gi, "<url>")
    .replace(/[A-Z]:\\[^\r\n]+/gi, "<path>")
    .replace(/\b\d{4,}\b/g, "<n>")
    .replace(/attempt\s+\d+:/gi, "attempt:")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1000);
}

function summarizeEvidence(details: string) {
  const evidence = details
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /evidence|screenshot|\.png|\.html|\.json/i.test(line))
    .slice(-3)
    .map((line) => line.slice(0, 500));
  return evidence.join(" | ") || "详见任务日志和失败知识库";
}

function resolutionHint(message: string) {
  if (/not logged in|login is missing|未登录|登录态/i.test(message)) {
    return "打开对应平台登录窗口，完成登录并保存 Edge/Ltool 登录态后重试。";
  }
  if (/title length|标题.*(?:长度|字)/i.test(message)) {
    return "调用平台标题 LLM 重新生成：头条/百家号 8-25 字，微信 26-35 字。";
  }
  if (/no cover|no image|无图片|封面/i.test(message)) {
    return "校验生成封面；不可用时从 old 目录选择最大的有效采集图复制为 collected-cover。";
  }
  if (/locator|button.*not found|selected-cover|保存.*证据|save evidence/i.test(message)) {
    return "查看失败截图、HTML 和按钮快照；使用 record:publish 录制当前平台最短人工动作并收窄选择器。";
  }
  if (/Target page|context or browser has been closed|extension not connected|timeout|ECONN|socket/i.test(message)) {
    return "确认 Edge profile 未并发占用、bridge 使用空闲端口；在不可逆提交前按退避策略重试。";
  }
  if (/not confirmed|QR|二维码/i.test(message)) {
    return "二维码已进入人工确认阶段，保持浏览器打开并在有效期内扫码；不要自动创建重复发布。";
  }
  return "先检查结构化失败证据和最后成功步骤；仅在不可逆提交前允许自动补偿。";
}
