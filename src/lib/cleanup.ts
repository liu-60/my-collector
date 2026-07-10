import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  acquireAutomationLock,
  acquireDataLock,
  acquirePublishLock,
  maintainAutomationLock,
  maintainDataLock,
  maintainPublishLock,
  releaseAutomationLock,
  releaseDataLock,
  releasePublishLock,
} from "./automation-lock";
import { listCollectorItems, queueClearCollectorItems } from "./items";
import { queueClearLlmLogs } from "./llm-logs";
import { itemRoot, mainDocRoot } from "./paths";
import { getRedisClient } from "./redis";
import { getAutomationTaskStatus, queueClearCurrentAutomationTask } from "./task-status";
import { queueClearTaskLogs } from "./task-logs";

export async function cleanupTestData(options: { dryRun?: boolean } = {}) {
  const redis = await getRedisClient();
  const lockToken = options.dryRun ? null : await acquireAutomationLock(redis);
  if (!options.dryRun && !lockToken) {
    throw new CleanupConflictError("自动化任务正在运行，不能清理测试数据");
  }
  const stopLockHeartbeat = lockToken ? maintainAutomationLock(redis, lockToken) : null;
  const publishLockToken = options.dryRun ? null : await acquirePublishLock(redis);
  if (!options.dryRun && !publishLockToken) {
    stopLockHeartbeat?.();
    if (lockToken) await releaseAutomationLock(redis, lockToken);
    throw new CleanupConflictError("发布任务正在运行，不能清理测试数据");
  }
  const stopPublishHeartbeat = publishLockToken ? maintainPublishLock(redis, publishLockToken) : null;
  const dataLockToken = options.dryRun ? null : await acquireDataLock(redis);
  if (!options.dryRun && !dataLockToken) {
    stopPublishHeartbeat?.();
    if (publishLockToken) await releasePublishLock(redis, publishLockToken);
    stopLockHeartbeat?.();
    if (lockToken) await releaseAutomationLock(redis, lockToken);
    throw new CleanupConflictError("数据正在写入，不能清理测试数据");
  }
  const stopDataHeartbeat = dataLockToken ? maintainDataLock(redis, dataLockToken) : null;

  try {
    return await cleanupWithLock(redis, options);
  } finally {
    stopDataHeartbeat?.();
    if (dataLockToken) await releaseDataLock(redis, dataLockToken);
    stopPublishHeartbeat?.();
    if (publishLockToken) await releasePublishLock(redis, publishLockToken);
    stopLockHeartbeat?.();
    if (lockToken) await releaseAutomationLock(redis, lockToken);
  }
}

async function cleanupWithLock(
  redis: Awaited<ReturnType<typeof getRedisClient>>,
  options: { dryRun?: boolean },
) {
  const taskStatus = await getAutomationTaskStatus();
  if (taskStatus.active) {
    throw new CleanupConflictError(`任务 #${taskStatus.number} 正在处理中，不能清理测试数据`);
  }

  const items = await listCollectorItems(redis, 10000);
  const root = path.resolve(mainDocRoot);
  const targets = new Set(items.map((item) => path.resolve(item.artifactUrl || itemRoot(item.number))));

  const rootEntries = await fs.readdir(root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const entry of rootEntries) {
    if (entry.isDirectory() && /^\d+$/.test(entry.name)) {
      targets.add(path.resolve(root, entry.name));
    }
  }

  const paths = [...targets].sort();
  for (const target of paths) {
    if (!target.startsWith(root + path.sep)) {
      throw new Error(`拒绝删除 MAIN_DOC_ROOT 之外的路径：${target}`);
    }
  }

  if (options.dryRun) {
    return {
      ok: true,
      dryRun: true,
      itemCount: items.length,
      directoryCount: paths.length,
      paths,
    };
  }

  const staged = await stageCleanupDirectories(root, paths);
  let itemCount: number;
  let taskLogCount: number;
  let llmLogCount: number;
  try {
    const multi = redis.multi();
    [itemCount, taskLogCount, llmLogCount] = await Promise.all([
      queueClearCollectorItems(redis, multi),
      queueClearTaskLogs(redis, multi),
      queueClearLlmLogs(redis, multi),
    ]);
    queueClearCurrentAutomationTask(multi, "测试数据已清理，当前没有正在处理的任务。");
    await multi.exec();
  } catch (error) {
    await restoreCleanupDirectories(staged).catch((restoreError) => {
      throw new AggregateError([error, restoreError], "清理 Redis 失败，且素材目录恢复失败");
    });
    throw error;
  }
  await fs.rm(staged.quarantineDir, { recursive: true, force: true });

  return {
    ok: true,
    dryRun: false,
    itemCount,
    directoryCount: paths.length,
    taskLogCount,
    llmLogCount,
    paths,
  };
}

export async function stageCleanupDirectories(root: string, paths: string[]) {
  const quarantineDir = path.join(root, `.collector-cleanup-${crypto.randomUUID()}`);
  const moved: Array<{ source: string; staged: string }> = [];
  await fs.mkdir(quarantineDir, { recursive: true });
  try {
    for (const source of paths) {
      const exists = await fs.stat(source).then((stat) => stat.isDirectory()).catch(() => false);
      if (!exists) continue;
      const stagedPath = path.join(quarantineDir, path.basename(source));
      await fs.rename(source, stagedPath);
      moved.push({ source, staged: stagedPath });
    }
    return { quarantineDir, moved };
  } catch (error) {
    await restoreCleanupDirectories({ quarantineDir, moved });
    throw error;
  }
}

export async function restoreCleanupDirectories(staged: {
  quarantineDir: string;
  moved: Array<{ source: string; staged: string }>;
}) {
  for (const entry of [...staged.moved].reverse()) {
    await fs.rename(entry.staged, entry.source);
  }
  await fs.rm(staged.quarantineDir, { recursive: true, force: true });
}

export class CleanupConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CleanupConflictError";
  }
}
