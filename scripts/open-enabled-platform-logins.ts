import { spawn } from "node:child_process";
import path from "node:path";
import { getAppConfig } from "../src/lib/app-config";

const config = await getAppConfig();
const platforms = config.publishPlatforms;

if (platforms.length === 0) {
  throw new Error("No enabled publishing platform is configured.");
}

const launcher = path.join(config.contentFactoryDir, "Ltool", "scripts", "launch-edge-ltool.js");
console.log(`Opening login checks only for enabled platforms: ${platforms.join(", ")}`);

const child = spawn(process.execPath, [launcher, "--platform", platforms.join(",")], {
  cwd: config.contentFactoryDir,
  stdio: "inherit",
  windowsHide: false,
});

await new Promise<void>((resolve, reject) => {
  child.once("error", reject);
  child.once("close", (code) => {
    if (code === 0) resolve();
    else reject(new Error(`Login launcher exited with code ${code ?? "unknown"}.`));
  });
});
