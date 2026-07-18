import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

test("stack startup derives Edge tabs and login-state checks from enabled platforms", async () => {
  const startScript = await fs.readFile(path.join(process.cwd(), "scripts", "start-all.ps1"), "utf8");
  const stateSaver = await fs.readFile(
    path.join(process.cwd(), "content-factory", "Ltool", "scripts", "save-edge-login-state.js"),
    "utf8",
  );

  assert.match(startScript, /Get-EnabledPublishPlatforms/);
  assert.match(startScript, /\$edgeArgs \+= \$EnabledPlatformLoginUrls/);
  assert.match(startScript, /"--platform", \(\$Platforms -join ","\)/);
  assert.match(stateSaver, /resolveExpectedDomains/);
  assert.match(stateSaver, /args\.platform/);
});
