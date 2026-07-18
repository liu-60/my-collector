# 来源说明

## wechat-gzh-compatible-article

- 参考项目：https://github.com/isjiamu/gzh-design-skill
- 上游许可：AGPL-3.0-or-later
- 使用方式：仅实现输入 Markdown 的兼容边界和内容结构建议；没有复制上游主题、脚本、组件、提示词或源代码。
- 能力边界：本 Skill 只生成 Markdown 内容；公众号 HTML 由本项目独立实现的发布前排版器生成，没有复制上游主题或代码。

## xiaohongshu-mobile-note

- 格式参考：https://github.com/findhappyman/ai-skills/blob/master/article-optimizer/references/xiaohongshu-format-guide.md
- 上游声明：仓库元数据声明 MIT；截至适配时仓库根目录未提供 LICENSE 文件。
- 使用方式：依据通用格式思想重新编写规则，没有复制原文；移除了“直接复用公众号标题和正文”等与平台独有内容目标冲突的要求。

## persona-prompts

### 固定上游与身份映射（检索于 2026-07-18）

- 通用人物蒸馏骨架：Nuwa `references/extraction-framework.md`、`references/skill-template.md`，commit `72857dc720f4d1dd3e68a40a544341dfc65ea33e`，MIT。采用“表达方式、心智模型、决策启发、反模式、诚实边界”的蒸馏结构。
- 专业 AI 开发类：VoltAgent `categories/05-data-ai/ai-engineer.md`、`llm-architect.md`、`prompt-engineer.md`，commit `947b44ca0c58d606b084e9cb1a2389335b49278b`，MIT。提炼系统设计、评测、部署、成本、安全和可观测性检查框架。
- 情感陪伴类：prompts.chat 社区角色素材，commit `87b71fb291b711354f05da12f1185c0bf61fe86a`，提示词数据 CC0、站点代码 MIT；结合 Nuwa 的诚实边界结构，独立重写为非治疗、非依赖式陪伴角色。
- 副业搞钱类：VoltAgent `categories/08-business-product/growth-loops.md`、`categories/08-business-product/business-analyst.md`、`categories/10-research-analysis/market-researcher.md`，同上 commit/MIT；并参考 GPT-Prompt-Hub 的角色输出模板，commit `b69228ae328779b0e2d8e01e603463c9263caccc`，MIT。提炼低成本验证、单位经济、回本周期和止损规则。
- 未逐字复制上游长提示词；当前三套提示词是基于上述固定文件与方法蒸馏后的项目内中文版本，避免人格冒充，并保留平台协议、事实忠实和安全约束的更高优先级。

- 人格蒸馏结构参考：https://github.com/alchaincyf/nuwa-skill（MIT）；检索日期：2026-07-18。
- AI 工程与商业方法参考：https://github.com/VoltAgent/awesome-claude-code-subagents（MIT）；检索日期：2026-07-18。
- 情感陪伴与角色素材参考：https://github.com/f/prompts.chat（提示词数据 CC0、站点代码 MIT）；检索日期：2026-07-18。
- 角色输出结构参考：https://github.com/LichAmnesia/GPT-Prompt-Hub（MIT）；检索日期：2026-07-18。
- 使用方式：只蒸馏“身份与语气、心智模型、决策规则、输出契约、反模式、诚实与安全”的通用方法；三类中文人物提示词均为针对本项目边界独立重写的原创文本，没有复制上游长提示词、代码或示例，也不冒充公众人物或暗示背书。
- 排除范围：没有复制任何 AGPL 或 source-available 人物提示词文本。
