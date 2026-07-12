# 平台内容 Skills 模块设计

## 目标

采集原文后，针对每个平台独立装配“平台角色提示词 + 已启用 Skills + 输出格式约束”，生成平台独有内容。Skills 使用独立目录与 manifest，可通过新增文件夹扩展，不需要修改提示词装配代码。

## 核心边界

- 平台角色提示词负责身份、立场、语气和内容取舍。
- Skill 负责可复用的工作流、平台格式、质量检查和输出介质。
- 输出格式提示词负责 `<ARTICLE>` / `<IMAGE_PROMPT>` 协议，是最高优先级的结构约束。
- Skill 中的示例只能作为格式示例，不能被模型当成来源事实。
- 每个 Skill 必须声明支持的平台；跨平台装载立即失败，禁止静默串用。

## 目录和 manifest

```text
content-skills/
  README.md
  NOTICE.md
  wechat-gzh-compatible-article/
    manifest.json
    SKILL.md
  xiaohongshu-mobile-note/
    manifest.json
    SKILL.md
```

manifest 字段：

- `id`：稳定且唯一的小写标识。
- `name`、`description`、`version`：展示和版本信息。
- `platforms`：允许装载的平台 ID。
- `priority`：同一平台内的稳定装载顺序。
- `entry`：入口 Markdown，默认 `SKILL.md`，必须位于 Skill 自身目录内。
- `outputFormat`：`markdown` 或 `plain_text`。
- `source`：上游 URL、许可证和采用方式。

默认根目录是仓库 `content-skills/`，可用 `CONTENT_SKILLS_DIR` 覆盖。加载器拒绝重复 ID、非法 manifest、目录穿越、缺失入口和不支持目标平台的 Skill。

## 上游方案

### 公众号

`isjiamu/gzh-design-skill` 是 AGPL-3.0 的公众号 HTML 排版 Skill，且明确“不负责写作”。本项目不复制其主题、脚本或组件库，避免把 AGPL 衍生义务不透明地带入当前代码；内置 Skill 只约束模型输出结构稳定的 Markdown，使其可在后续独立阶段交给该上游 Skill 排版。

### 小红书

`findhappyman/ai-skills` 的小红书指南使用 MIT 许可证。内置 Skill 适配其移动优先纯文本规则：无 HTML/Markdown、短段落、用 `「」` 强调、用全角 `｜` 表示引用。该仓库规模未达到项目“成熟开源方案”的 1000 stars 门槛，因此作为有署名的格式参考，而不是引入运行时依赖。

## 提示词和存储

每个平台的 `PlatformPromptSet` 增加 `skillIds`。默认公众号加载 `wechat-gzh-compatible-article`，默认小红书加载 `xiaohongshu-mobile-note`，其他平台默认不加载 Skill。

Redis 中旧提示词记录可能没有 `skillIds`：读取时给缺失字段补该平台默认 Skill；显式保存空数组表示用户主动禁用所有 Skills。保存时校验 Skill 存在并支持目标平台。

系统提示词按以下顺序装配：

```text
平台角色提示词
平台 Skills（按 priority、id 排序）
输出格式提示词
润色程度约束
```

## 产物

- `markdown` Skill 继续输出 `.md`。
- `plain_text` Skill 输出 `.txt`，不自动插入 Markdown H1。
- 小红书默认产物为 `.txt`；标题取第一行，但文件正文保持纯文本。
- 如果同一平台选中的 Skills 声明冲突的 `outputFormat`，生成前明确失败。

## UI 和 API

`GET /api/prompts` 同时返回平台提示词和可用 Skill 摘要。提示词页面在每个平台标签内显示多选 Skills，仅展示支持该平台的选项；保存沿用现有接口，并由服务端做最终绑定校验。

## 验收

- 新增 Skill 目录后可被自动发现，无需改注册表。
- 公众号系统提示词只包含公众号 Skill，小红书只包含小红书 Skill。
- 跨平台 Skill、重复 ID、路径穿越和冲突输出格式被拒绝。
- 旧 Redis 提示词自动获得平台默认 Skills；显式空数组保持为空。
- 小红书生成纯文本 `.txt`，正文无 Markdown/HTML；其他平台保持现有 `.md` 行为。
- 完整单元测试、类型检查通过；不运行 XcodeBuild，不改变发布自动化契约。
