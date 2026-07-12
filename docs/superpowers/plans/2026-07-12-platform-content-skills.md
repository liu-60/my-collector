# 平台内容 Skills 实施计划

> 目标：在采集原文后，由“平台角色提示词 + 可扩展 Skill + 输出协议”共同生成平台独有内容；默认支持公众号兼容 Markdown 与小红书纯文本，并保留其他平台现状。

## 任务 1：实现独立 Skill 运行时

**文件：**

- 新增：`src/lib/content-skills.ts`
- 新增：`src/lib/content-skills.test.ts`
- 新增：`content-skills/README.md`
- 新增：`content-skills/NOTICE.md`
- 新增：`content-skills/wechat-gzh-compatible-article/manifest.json`
- 新增：`content-skills/wechat-gzh-compatible-article/SKILL.md`
- 新增：`content-skills/xiaohongshu-mobile-note/manifest.json`
- 新增：`content-skills/xiaohongshu-mobile-note/SKILL.md`

1. 先写失败测试，覆盖自动发现、稳定排序、平台隔离、重复 ID、入口路径穿越、缺失入口和输出格式冲突。
2. 运行 `npx tsx --test src/lib/content-skills.test.ts`，确认测试按预期失败。
3. 用 Zod 实现 manifest 严格校验、目录发现、平台装载与输出格式协商；默认根目录为 `content-skills/`，允许 `CONTENT_SKILLS_DIR` 覆盖。
4. 编写两个本地 Skill。公众号 Skill 只约束内容结构兼容性，不复制 AGPL 上游代码；小红书 Skill 以注明来源的格式规则适配为主。
5. 再次运行单测，确认全部通过。

## 任务 2：接入提示词模型、存储迁移和 API

**文件：**

- 修改：`src/lib/prompt.ts`
- 新增或修改：`src/lib/prompt.test.ts`
- 修改：`src/app/api/prompts/route.ts`

1. 先写失败测试，覆盖平台默认 `skillIds`、旧 Redis 数据补默认值、显式空数组不被覆盖、非法/跨平台 Skill 绑定被拒绝。
2. 为 `PlatformPromptSet` 增加 `skillIds`，实现读取时兼容迁移；公众号和小红书启用各自默认 Skill，其他平台保持空数组。
3. 保存前使用 Skill 运行时校验绑定；GET 接口返回提示词和可用 Skill 摘要。
4. 运行提示词相关单测并确认通过。

## 任务 3：组合系统提示词并输出平台格式

**文件：**

- 修改：`src/lib/prompt.ts`
- 修改：`src/lib/llm.ts`
- 修改：`src/lib/llm.test.ts`

1. 先写失败测试，验证组合顺序为“平台角色 → Skills → 输出协议 → 润色约束”，且 Skill 示例不得成为事实来源。
2. 写集成测试，验证小红书只装载小红书 Skill、生成 `.txt` 且不插入 Markdown H1；公众号只装载公众号 Skill并继续生成 `.md`。
3. 在生成前装载目标平台 Skills，并根据协商后的 `outputFormat` 选择文件扩展名与正文规范化策略。
4. 运行 `npx tsx --test src/lib/prompt.test.ts src/lib/llm.test.ts src/lib/content-skills.test.ts`。

## 任务 4：提示词页面增加 Skills 配置

**文件：**

- 修改：`src/components/prompts-client.tsx`
- 按需修改：`src/app/prompts/page.tsx`

1. 使用 GET 返回的 Skill 摘要，在每个平台标签内展示仅支持该平台的多选项。
2. 保存时沿用现有 PUT 请求，提交对应平台 `skillIds`；允许显式全部关闭。
3. 不增加新的平台专用注册代码，后续新增目录即可被服务端发现。

## 任务 5：自测、对抗审查与交付

1. 运行 `npm test`、`npm run typecheck`、`git diff --check`。
2. 检查默认 Skill 隔离、旧数据迁移、`.txt`/`.md` 产物与 API/UI 数据契约。
3. 启动独立审查 Agent，从安全边界、兼容性、测试缺口和范围膨胀四个方向对抗审查。
4. 修复 Critical/Important 问题后重新运行验证，并用中文 Git Log 提交。

