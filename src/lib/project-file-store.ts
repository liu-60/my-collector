import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

export async function readProjectJsonFile(fileName: string, projectRoot = process.cwd()): Promise<unknown | null> {
  const filePath = projectConfigPath(fileName, projectRoot);
  try {
    return JSON.parse(await readFile(filePath, "utf8")) as unknown;
  } catch (error) {
    if (isMissingFileError(error)) return null;
    if (error instanceof SyntaxError) {
      throw new Error(`项目配置文件 ${fileName} 不是有效 JSON。`);
    }
    throw error;
  }
}

export async function writeProjectJsonFile(fileName: string, value: unknown, projectRoot = process.cwd()): Promise<void> {
  const filePath = projectConfigPath(fileName, projectRoot);
  const configDirectory = resolve(projectRoot, "config");
  await mkdir(configDirectory, { recursive: true });

  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(temporaryPath, filePath);
}

function projectConfigPath(fileName: string, projectRoot: string) {
  if (!fileName || basename(fileName) !== fileName) {
    throw new Error("Project configuration file name must be a plain file name.");
  }
  return resolve(projectRoot, "config", fileName);
}

function isMissingFileError(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}
