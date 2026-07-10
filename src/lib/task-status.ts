import type { CollectorItem } from "./types";
import { getRedisClient } from "./redis";

const TASK_STATUS_KEY = "collector:automation:current-task";

export type AutomationTaskStatus =
  | {
      active: false;
      status: "idle";
      message: string;
      updatedAt: string;
    }
  | {
      active: true;
      status: "processing";
      itemId: string;
      number: number;
      url: string;
      startedAt: string;
      updatedAt: string;
      message: string;
    };

export async function getAutomationTaskStatus(): Promise<AutomationTaskStatus> {
  const redis = await getRedisClient();
  const value = await redis.get(TASK_STATUS_KEY);

  if (!value) {
    return idleStatus();
  }

  return JSON.parse(value) as AutomationTaskStatus;
}

export async function setCurrentAutomationTask(item: CollectorItem) {
  const redis = await getRedisClient();
  const now = new Date().toISOString();
  const status: AutomationTaskStatus = {
    active: true,
    status: "processing",
    itemId: item.id,
    number: item.number,
    url: item.url,
    startedAt: now,
    updatedAt: now,
    message: `正在处理 #${item.number}`,
  };

  await redis.set(TASK_STATUS_KEY, JSON.stringify(status));
}

export async function clearCurrentAutomationTask(message = "当前没有正在处理的任务。") {
  const redis = await getRedisClient();
  await redis.set(TASK_STATUS_KEY, JSON.stringify(createIdleStatus(message)));
}

export function queueClearCurrentAutomationTask(
  multi: ReturnType<Awaited<ReturnType<typeof getRedisClient>>["multi"]>,
  message = "当前没有正在处理的任务。",
) {
  multi.set(TASK_STATUS_KEY, JSON.stringify(createIdleStatus(message)));
}

function createIdleStatus(message: string): AutomationTaskStatus {
  return {
    active: false,
    status: "idle",
    message,
    updatedAt: new Date().toISOString(),
  };
}

function idleStatus(): AutomationTaskStatus {
  return {
    active: false,
    status: "idle",
    message: "当前没有正在处理的任务。",
    updatedAt: new Date().toISOString(),
  };
}
