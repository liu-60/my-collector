# Task 3 对抗审查

## 范围

- 审查 `article-quality.ts`、`llm.ts`、`types.ts`、`automation-runner.ts` 及 Task 3 测试。
- 只读复现：首稿已成功解析但低分，二次质量重写的传输请求失败时，`generateArticleWithCompletion()` 以 `revision transport failed` 抛出。

## 发现

### P1 - 二次质量重写失败会丢弃已成功解析的首稿

- 位置：`src/lib/llm.ts:115-141`
- 影响：首稿已经通过输出协议解析并获得质量报告后，低分优化属于附加改进；但二次 `complete()`、其格式修复或二次解析只要任一失败，异常会直接使整个平台生成失败。这样会丢弃一个可审核、且已明确标记低分及问题的首稿，降低自动化可用性并违反“低分调整一次”的降级预期。
- 复现：首个 `文章生成` 返回 `<ARTICLE>作为 AI，我不能完成。</ARTICLE><IMAGE_PROMPT>封面</IMAGE_PROMPT>`，第二个 `文章生成` 抛出 `revision transport failed`，函数整体抛错而不是返回首稿及首稿评分。
- 建议：保留首稿的 `parsed` 和 `quality`；仅包裹二次质量重写路径。二次调用、格式修复或解析失败时，保留首稿并记录可观测的质量重写失败信息（不重新循环、不发布伪造高分）。为该降级路径增加回归测试。

### P2 - 缺少质量字段的兼容注入器会被持久化为“0 分”

- 位置：`src/lib/automation-runner.ts:315-317`
- 影响：`GeneratedArticle` 明确允许质量字段缺失以兼容旧测试/扩展注入器，但持久化时将缺失值写成 `qualityScore: 0`。`0` 表示经过评分且极低质，和“未评估”不同；后续 UI 审核会误判历史或扩展生成的内容。
- 建议：保持这些字段为 `undefined`（schema 已允许 optional），或引入明确的 `qualityStatus: "not_evaluated"`，不要将未评估伪装为 0 分。

## 已确认

- 固定阈值为 80；首稿低于阈值时只发起一次完整生成重写，二次结果即使仍低于阈值也不会再循环。
- 协议修复使用独立的 `repairPrompt`；质量重写使用完整 `systemPrompt`，无发布或并发副作用。
- 评分仅覆盖协议/结构/模型自述信号，代码注释明确不宣称验证事实真实性。
- 聚焦测试通过：17/17；`git diff --check` 无空白错误（仅现有 CRLF 警告）。
