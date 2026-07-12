import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  discoverContentSkills,
  loadPlatformContentSkills,
} from "./content-skills";

test("discovers skills from directories and sorts them by priority then id", async () => {
  await withSkillRoot(async (root) => {
    await writeSkill(root, "later", {
      id: "later",
      platforms: ["wechat"],
      priority: 200,
      instructions: "LATER_SKILL",
    });
    await writeSkill(root, "second", {
      id: "second",
      platforms: ["wechat"],
      priority: 100,
      instructions: "SECOND_SKILL",
    });
    await writeSkill(root, "first", {
      id: "first",
      platforms: ["wechat"],
      priority: 100,
      instructions: "FIRST_SKILL",
    });

    const skills = await discoverContentSkills({ rootDir: root });
    const loaded = await loadPlatformContentSkills({
      platform: "wechat",
      skillIds: ["later", "second", "first"],
      rootDir: root,
    });

    assert.deepEqual(skills.map((skill) => skill.manifest.id), ["first", "second", "later"]);
    assert.deepEqual(skills.map((skill) => skill.instructions), ["FIRST_SKILL", "SECOND_SKILL", "LATER_SKILL"]);
    assert.deepEqual(loaded.skills.map((skill) => skill.manifest.id), ["first", "second", "later"]);
    assert.equal(loaded.outputFormat, "markdown");
  });
});

test("loads only explicitly selected skills supported by the requested platform", async () => {
  await withSkillRoot(async (root) => {
    await writeSkill(root, "wechat-only", {
      id: "wechat-only",
      platforms: ["wechat"],
      instructions: "WECHAT_SKILL",
    });
    await writeSkill(root, "xhs-only", {
      id: "xhs-only",
      platforms: ["xiaohongshu"],
      outputFormat: "plain_text",
      instructions: "XHS_SKILL",
    });

    const loaded = await loadPlatformContentSkills({
      platform: "xiaohongshu",
      skillIds: ["xhs-only"],
      rootDir: root,
    });

    assert.deepEqual(loaded.skills.map((skill) => skill.manifest.id), ["xhs-only"]);
    assert.equal(loaded.outputFormat, "plain_text");
    await assert.rejects(
      () => loadPlatformContentSkills({
        platform: "xiaohongshu",
        skillIds: ["wechat-only"],
        rootDir: root,
      }),
      /wechat-only.*不支持.*xiaohongshu/,
    );
    await assert.rejects(
      () => loadPlatformContentSkills({
        platform: "xiaohongshu",
        skillIds: ["missing"],
        rootDir: root,
      }),
      /未找到.*missing/,
    );
  });
});

test("rejects duplicate ids and conflicting output formats", async () => {
  await withSkillRoot(async (root) => {
    await writeSkill(root, "one", {
      id: "duplicate",
      platforms: ["wechat"],
      outputFormat: "markdown",
    });
    await writeSkill(root, "two", {
      id: "duplicate",
      platforms: ["wechat"],
      outputFormat: "markdown",
    });

    await assert.rejects(() => discoverContentSkills({ rootDir: root }), /重复.*duplicate/);
  });

  await withSkillRoot(async (root) => {
    await writeSkill(root, "markdown", {
      id: "markdown",
      platforms: ["wechat"],
      outputFormat: "markdown",
    });
    await writeSkill(root, "plain", {
      id: "plain",
      platforms: ["wechat"],
      outputFormat: "plain_text",
    });

    await assert.rejects(
      () => loadPlatformContentSkills({
        platform: "wechat",
        skillIds: ["markdown", "plain"],
        rootDir: root,
      }),
      /输出格式冲突.*markdown.*plain_text/,
    );
  });
});

test("rejects entry path traversal and missing entry files", async () => {
  await withSkillRoot(async (root) => {
    await fs.writeFile(path.join(root, "outside.md"), "OUTSIDE", "utf8");
    await writeSkill(root, "escape", {
      id: "escape",
      platforms: ["wechat"],
      entry: "../outside.md",
    });

    await assert.rejects(() => discoverContentSkills({ rootDir: root }), /escape.*入口.*目录/);
  });

  await withSkillRoot(async (root) => {
    await writeSkill(root, "missing", {
      id: "missing",
      platforms: ["wechat"],
      entry: "NOT_FOUND.md",
      writeEntry: false,
    });

    await assert.rejects(() => discoverContentSkills({ rootDir: root }), /missing.*入口.*不存在/);
  });
});

test("bundled WeChat and Xiaohongshu skills declare isolated article guidance", async () => {
  const skills = await discoverContentSkills();
  const byId = new Map(skills.map((skill) => [skill.manifest.id, skill]));
  const wechat = byId.get("wechat-gzh-compatible-article");
  const xiaohongshu = byId.get("xiaohongshu-mobile-note");

  assert.ok(wechat);
  assert.ok(xiaohongshu);
  assert.deepEqual(wechat.manifest.platforms, ["wechat"]);
  assert.equal(wechat.manifest.outputFormat, "markdown");
  assert.equal(wechat.manifest.source.mode, "compatibility-only");
  assert.match(wechat.instructions, /Markdown/);
  assert.match(wechat.instructions, /不要执行命令/);
  assert.doesNotMatch(wechat.instructions, /npm install|python\s+[^\s]+\.py|运行 `[^`]+`/);
  assert.deepEqual(xiaohongshu.manifest.platforms, ["xiaohongshu"]);
  assert.equal(xiaohongshu.manifest.outputFormat, "plain_text");
  assert.equal(xiaohongshu.manifest.source.mode, "adapted-guidance");
  assert.match(xiaohongshu.instructions, /禁止.*Markdown|不得.*Markdown/);
  assert.match(xiaohongshu.instructions, /标题.*不超过 20/);
});

async function withSkillRoot(run: (root: string) => Promise<void>) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "collector-content-skills-"));
  try {
    await run(root);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function writeSkill(root: string, directory: string, input: {
  id: string;
  platforms: string[];
  priority?: number;
  entry?: string;
  outputFormat?: "markdown" | "plain_text";
  instructions?: string;
  writeEntry?: boolean;
}) {
  const skillDir = path.join(root, directory);
  const entry = input.entry ?? "SKILL.md";
  await fs.mkdir(skillDir, { recursive: true });
  await fs.writeFile(path.join(skillDir, "manifest.json"), JSON.stringify({
    id: input.id,
    name: input.id,
    description: `${input.id} description`,
    version: 1,
    platforms: input.platforms,
    priority: input.priority ?? 100,
    entry,
    outputFormat: input.outputFormat ?? "markdown",
    capability: "article-guidance",
    source: {
      url: "https://example.com/source",
      license: "original",
      mode: "original",
    },
  }, null, 2), "utf8");

  if (input.writeEntry !== false && !entry.startsWith("..")) {
    const entryPath = path.join(skillDir, entry);
    await fs.mkdir(path.dirname(entryPath), { recursive: true });
    await fs.writeFile(entryPath, input.instructions ?? input.id, "utf8");
  }
}
