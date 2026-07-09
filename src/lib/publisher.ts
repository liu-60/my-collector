import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getAppConfig } from "./app-config";

const execFileAsync = promisify(execFile);

type PublishResult = {
  success: boolean;
  platform?: string;
  title?: string;
  postUrl?: string;
  publishStatus?: string;
  qrScreenshot?: string;
  dryRun?: boolean;
  error?: string;
};

type SuccessfulPublishResult = PublishResult & {
  success: true;
  postUrl: string;
  platform: string;
};

export class PublishSequenceError extends Error {
  constructor(
    message: string,
    readonly platform: string,
    readonly completedResults: SuccessfulPublishResult[],
    readonly failedResults: Array<{ platform: string; message: string }> = [],
  ) {
    super(message);
    this.name = "PublishSequenceError";
  }
}

export async function publishWithContentFactoryPlatform(
  dir: string,
  platform: string,
  options: { dryRun?: boolean } = {},
): Promise<SuccessfulPublishResult> {
  const config = await getAppConfig();
  const args = [
    "Ltool/scripts/collector-publish.js",
    "--dir",
    dir,
    "--platform",
    platform,
    "--timeout",
    "240000",
  ];

  if (options.dryRun) {
    args.push("--dry-run");
  }

  const { stdout, stderr } = await execFileAsync(process.execPath, args, {
    cwd: config.contentFactoryDir,
    maxBuffer: 30 * 1024 * 1024,
    timeout: 300_000,
    windowsHide: true,
  });
  const marker = stdout
    .split(/\r?\n/)
    .find((line) => line.startsWith("COLLECTOR_PUBLISH_RESULT "));

  if (!marker) {
    throw new Error(`content-factory did not return a publish result.\n${stdout}\n${stderr}`);
  }

  const result = JSON.parse(marker.replace("COLLECTOR_PUBLISH_RESULT ", "")) as PublishResult;

  if (!result.success) {
    throw new Error(result.error || "content-factory publish failed.");
  }

  if (!result.postUrl) {
    throw new Error("content-factory publish result did not include postUrl.");
  }

  return { ...result, platform: result.platform || platform } as SuccessfulPublishResult;
}

export async function publishWithContentFactory(
  dir: string,
  options: { dryRun?: boolean; platforms?: string[] } = {},
): Promise<SuccessfulPublishResult[]> {
  const config = await getAppConfig();
  const platforms = options.platforms?.length ? options.platforms : config.publishPlatforms;
  const results: SuccessfulPublishResult[] = [];
  const failures: Array<{ platform: string; message: string }> = [];

  for (const platform of platforms) {
    try {
      results.push(await publishWithContentFactoryPlatform(dir, platform, options));
    } catch (error) {
      failures.push({
        platform,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (failures.length) {
    const completed = results.map((result) => result.platform).join(", ") || "none";
    const failed = failures.map((failure) => `${failure.platform}: ${failure.message}`).join("\n\n");
    throw new PublishSequenceError(
      `Publish failed on ${failures.map((failure) => failure.platform).join(", ")}. Completed platforms: ${completed}.\n\n${failed}`,
      failures[0].platform,
      results,
      failures,
    );
  }

  return results;
}
