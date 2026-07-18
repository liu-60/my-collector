# Prompt Studio Task 5 交付报告

## 完成内容

- 将提示词页改造成以 Telegram 机器人为入口的工作台：机器人路由只读，界面不显示 token 或聊天 ID。
- 目标平台仅使用所选机器人的 `platforms`，并在有未保存修改时阻止机器人/平台切换。
- 支持编辑当前人格提示词、平台三类提示词与润色程度、组合补充指令和平台兼容的 Skills。
- Skills 列表展示优先级和来源链接；预览请求以当前草稿为输入并做 250ms 防抖。
- 右侧按组合模块顺序展示最终系统提示词与格式修复提示词；预览失败不会覆盖草稿。
- 保存、重新加载、离页保护和未保存状态均已实现。
- 仪表盘的平台产物中展示质量分、自动重写标识，以及质量问题 tooltip。

## TDD 证据

1. 先新增 `src/lib/prompt-studio-ui.test.ts`。
2. RED：`node --import tsx --test src/lib/prompt-studio-ui.test.ts` 因缺少 `prompt-studio-ui` 模块失败。
3. GREEN：新增映射函数后同一命令通过 2/2。

## 验证结果

- PASS：`node --import tsx --test src/lib/prompt-studio-ui.test.ts`（2/2）。
- PASS：Task 5 相关文件 `git diff --check`（无空白错误）。
- BLOCKED（非 Task 5 代码）：`npm run typecheck` 在 `src/app/api/prompt-studio/route.test.ts:10` 失败；该文件引用的 `ContentSkillValidationError` 未从 `src/lib/content-skills.ts` 导出。Task 5 未改动该 API 或 LLM 文件。

## 修改文件

- `src/components/prompts-client.tsx`
- `src/components/prompt-studio-preview.tsx`
- `src/components/dashboard-client.tsx`
- `src/lib/prompt-studio-ui.ts`
- `src/lib/prompt-studio-ui.test.ts`
- `src/app/globals.css`
