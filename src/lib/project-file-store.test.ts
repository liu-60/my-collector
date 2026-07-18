import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readProjectJsonFile, writeProjectJsonFile } from "./project-file-store";

test("persists project configuration as UTF-8 JSON below config", async () => {
  const projectRoot = await mkdtemp(join(tmpdir(), "collector-project-config-"));

  try {
    assert.equal(await readProjectJsonFile("prompt-studio.json", projectRoot), null);

    await writeProjectJsonFile("prompt-studio.json", { title: "提示词工程", version: 1 }, projectRoot);

    assert.deepEqual(await readProjectJsonFile("prompt-studio.json", projectRoot), {
      title: "提示词工程",
      version: 1,
    });
    assert.match(await readFile(join(projectRoot, "config", "prompt-studio.json"), "utf8"), /提示词工程/);
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("rejects paths outside the project config directory", async () => {
  await assert.rejects(
    () => readProjectJsonFile("../secrets.json", process.cwd()),
    /must be a plain file name/i,
  );
});
