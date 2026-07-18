import assert from "node:assert/strict";
import test from "node:test";
import { platformsForBot, previewModuleLabels, promptRecipeKey } from "./prompt-studio-ui";

test("available platforms are restricted to the selected bot", () => {
  assert.deepEqual(
    platformsForBot({ platforms: ["wechat", "toutiao"] }),
    ["wechat", "toutiao"],
  );
});

test("builds a browser-safe recipe key without importing server prompt storage", () => {
  assert.equal(promptRecipeKey("ai-developer", "wechat"), "ai-developer:wechat");
});

test("preview labels preserve composition module order", () => {
  assert.deepEqual(
    previewModuleLabels({
      modules: [
        { kind: "platform-main", label: "平台主模块" },
        { kind: "persona", label: "人格" },
        { kind: "recipe", label: "组合补充指令" },
        { kind: "skills", label: "Skills" },
        { kind: "platform-format", label: "平台输出协议" },
      ],
    }),
    ["平台主模块", "人格", "组合补充指令", "Skills", "平台输出协议"],
  );
});
