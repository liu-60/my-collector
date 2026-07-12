# 平台内容 Skills

这里存放文章模型可读取的“内容指导 Skill”。运行时只读取 manifest 明确声明的入口文件，不执行 Skill 中的命令，也不会把 Skill 文件复制到平台产物目录。

## 新增 Skill

在本目录新增一个文件夹，并包含：

- `manifest.json`：声明唯一 ID、支持平台、优先级、输出格式、能力边界和来源。
- `SKILL.md`：只写内容策划、结构、表达和质量检查规则。

目录会被自动发现，不需要修改代码注册表。入口文件最大 128 KiB；入口路径必须位于 Skill 自身目录内。一个平台同时启用的 Skills 必须使用相同 `outputFormat`。

manifest 示例：

```json
{
  "id": "example-article-guidance",
  "name": "示例内容 Skill",
  "description": "说明这个 Skill 解决什么问题",
  "version": 1,
  "platforms": ["wechat"],
  "priority": 100,
  "entry": "SKILL.md",
  "outputFormat": "markdown",
  "capability": "article-guidance",
  "source": {
    "url": "https://example.com/source",
    "license": "original",
    "mode": "original"
  }
}
```

可用平台 ID：`wechat`、`toutiao`、`baijiahao`、`xiaohongshu`、`bilibili`、`x`。

默认读取仓库根目录下的 `content-skills/`；测试或部署可以用 `CONTENT_SKILLS_DIR` 指向另一个完整 Skill 根目录。
