# 提示词工作台与分层组装设计

## 目标

将机器人、人格、平台、内容 Skills 与提示词模块串联成一条可解释的生成链路：机器人继续只读地决定任务的人格和目标平台；提示词工作台负责维护可复用模块、组合配方和最终提示词预览；自动化运行时只使用已保存的组合结果。

## 范围与边界

- Telegram Bot token、聊天白名单、Bot 身份和 Bot→人格→平台绑定继续仅由环境配置与 secrets 文件维护，网页不得编辑或返回 token。
- 人格、平台模块、Skills 选择、润色强度和组合配方由 Redis 持久化，网页可编辑并实时预览。
- 发布平台 UI 录制、X/小红书草稿能力、采集和发布协议不在本次重构范围内；现有 X/小红书草稿禁用规则保持不变。
- 运行中的采集任务使用入队时写入的 `personaId` 与 `targetPublishPlatforms` 快照，后续编辑不会改变已有任务。

## 现状问题

当前 `PlatformPromptLibrary` 以平台为唯一维度，包含主提示词、格式提示词、修复提示词、润色强度和 Skill ID。人格来自静态代码，机器人绑定来自环境配置，页面只能按平台编辑提示词。结果是用户无法从一个界面看见某个机器人实际会选择的人格、平台、Skills 和最终系统提示词，也难以判断一段指令来自哪里。

## 方案选择

采用分层组装，而不是为每个“人格 × 平台”复制完整提示词。

### 不采用：平铺组合

为每个人格和平台组合存储一份完整主提示词、格式提示词和修复提示词。它初期直观，但六个平台与三个人格会产生十八份重复配置，平台格式协议或安全边界变更时容易漂移。

### 不采用：通用规则图

允许任意节点依赖、覆盖和排序的图模型。它能表达复杂策略，但当前只有固定的模块层级，额外的图编辑器与循环检测没有收益。

### 采用：固定层级的组合配方

平台模块和人格模块只维护一次；组合配方只记录某人格在某平台的可调项。固定顺序使运行时、预览和测试得到同一份结果。

## 领域模型

### 只读运行态关系

`BotBindingSummary` 是从现有 `TelegramBotBinding` 派生的无敏感字段对象：

```ts
type BotBindingSummary = {
  key: string;
  expectedBotId?: number;
  personaId: PersonaId;
  platforms: PlatformId[];
};
```

它只用于工作台筛选器与解释面板。实际 receiver 仍加载完整 binding，且 token 不经过 API。

### 可编辑人格模块

`PersonaPromptModule` 是人格的可编辑工作副本。它覆盖三个人格的名称、描述和提示词，但 `id` 不可改：

```ts
type PersonaPromptModule = {
  id: PersonaId;
  name: string;
  description: string;
  prompt: string;
};
```

未保存配置时由现有 `PERSONA_DEFINITIONS` 提供默认值。运行时通过 `getPersonaPromptModule` 读取保存后的副本，避免把编辑器逻辑散落进生成器。

### 可编辑平台模块

`PlatformPromptModule` 继承当前每平台的三个提示词字段和润色强度：

```ts
type PlatformPromptModule = {
  article_main: string;
  article_format: string;
  article_repair: string;
  polishLevel: number;
};
```

平台模块定义文章定位、平台表达、输出格式和格式修复协议；它不包含人格和 Skills，因而可独立维护。

### 人格 × 平台组合配方

`PromptRecipe` 只存储差异化选择，键为 `${personaId}:${platformId}`：

```ts
type PromptRecipe = {
  skillIds: string[];
  instruction: string;
};
```

- `skillIds` 必须存在、不能重复且必须兼容该平台。
- `instruction` 是可选的短补充指令，不能承担输出协议或绕过更高优先级边界。
- 未保存某个配方时，回退到该平台现有的 `skillIds` 与空补充指令，保证平滑迁移。

### 工作台库

```ts
type PromptStudioLibrary = {
  schemaVersion: 1;
  personas: Record<PersonaId, PersonaPromptModule>;
  platforms: Record<PlatformId, PlatformPromptModule>;
  recipes: Record<string, PromptRecipe>;
};
```

Redis 使用新键 `collector:prompt-studio-library:v1`。首次读取时从已有 `collector:platform-prompt-library:v1` 和静态人格定义迁移；旧键继续只读兼容，直到后续专门的清理迁移。

## 组合器

新模块 `prompt-composition.ts` 是唯一的正式组装入口。

```ts
type PromptCompositionInput = {
  personaId: PersonaId;
  platformId: PlatformId;
  library: PromptStudioLibrary;
  skills: ContentSkill[];
};

type PromptComposition = {
  systemPrompt: string;
  outputFormat: ContentOutputFormat;
  repairPrompt: string;
  modules: Array<{ kind: PromptModuleKind; id: string; label: string; content: string }>;
};
```

固定组装顺序：

1. 来源忠实、安全和高优先级边界；
2. 平台主模块；
3. 人格模块；
4. 当前配方的补充指令；
5. 按 manifest priority 排序的兼容 Skills；
6. 平台输出协议和润色强度。

`repairPrompt` 只由平台修复模块生成，不携带人格和 Skills，避免格式修复意外改写内容。自动化文章生成和编辑器预览都调用同一组合器；禁止在 UI 或 automation 内自行拼接字符串。

## API 设计

### `GET /api/prompt-studio`

返回 `{ library, skills, bots }`：

- `library`：可编辑提示词工作台库；
- `skills`：现有无敏感 Skill 摘要；
- `bots`：`BotBindingSummary[]`。

### `PUT /api/prompt-studio`

只接收 `library`。服务端使用 Zod 校验模块文本、润色范围、配方键、Skill 去重与平台兼容性，然后写入 Redis 并返回规范化后的库。请求中出现 token、聊天 ID 或机器人绑定字段时拒绝。

### `POST /api/prompt-studio/preview`

接收 `{ botKey, platformId, library? }`。服务端根据只读 Bot binding 验证平台属于该 Bot、从 Bot 得到 persona、装载对应 Skills，并返回 `PromptComposition`。可选 `library` 仅用于未保存草稿预览，不写入 Redis。

## 交互设计

提示词页重构为“提示词工作台”，保留现有 `/skills` 作为 Skill 目录页。

### 1. 生效关系栏

顶部使用 Bot 选择器。每个条目展示 Bot key、人格标签和平台数量；选择后显示只读关系：

`Bot → 人格 → 可发布平台`。

页面明确标注“机器人和密钥由环境配置管理”，不提供编辑按钮，避免用户误以为保存提示词会修改生产 Bot 路由。

### 2. 组合工作区

选择 Bot 后，仅展示该 Bot 支持的平台标签。选择平台后，主区域分为三个可折叠模块：

- 人格：名称、描述、提示词；显示由当前 Bot 固定选择的人格，其他人格可切换到人格库单独维护。
- 平台：主提示词、输出协议、修复协议与润色强度。
- Skills 与补充指令：多选只显示平台兼容 Skills；下方展示排序与来源；补充指令提供字符计数和“不得改变输出协议”的提示。

保存按钮只在有改动时启用，保存失败时定位到无效模块。切换 Bot 或平台前若有未保存修改，使用浏览器内确认提示，防止误丢编辑内容。

### 3. 最终提示词预览

右侧固定预览栏在选择组合后自动请求预览。它展示：

- 实际人格、平台、输出格式和启用 Skills；
- 按固定顺序排列的模块标签；
- 只读最终系统提示词；
- 校验错误，例如 Skill 与平台不兼容或该平台不属于所选 Bot。

预览不会调用 LLM、不会保存草稿，也不会包含 token 或聊天 ID。

## 运行时接入

`generateArticleWithDeepSeek` 与文章修复路径改为接收 `PromptComposition`，而不是独立的 `PlatformPromptSet`、`PersonaDefinition` 和 Skills 参数。`automation-runner` 保持以任务快照的 `personaId`、目标平台循环生成；每个平台在运行时读取同一个 `PromptStudioLibrary` 并调用组合器。

旧的 `/api/prompts` 和 `PromptLibrary` 暂时保留为兼容层，内部代理到新库；提示词页面改用 `/api/prompt-studio`。待迁移稳定后再单独删除旧接口与字段，避免本次混入无关破坏性变更。

## 错误处理与安全

- 所有模块文本必须非空；配方补充指令允许为空。
- `skillIds` 去重，且仅能选择 manifest 声明支持该平台的 Skill。
- Bot 不存在、平台不属于 Bot、人格不存在或配置解析失败时预览返回明确 4xx 错误。
- 运行时只信任入队任务中的人格和平台快照；工作台中的 Bot 信息只用于编辑体验和预览范围。
- Redis 读取旧配置失败时回退到默认模块；保存时永远写完整、经过验证的 v1 库。

## 测试与验收

1. 组合器测试：固定顺序、人格/平台/Skill/补充指令均出现；修复提示词不含人格或 Skills。
2. 配方测试：平台不兼容、重复 Skill、未知配方键和无效润色强度均被拒绝；旧平台提示词库可迁移。
3. API 测试：GET 不返回 token；PUT 不接受 Bot 绑定；预览拒绝不属于 Bot 的平台。
4. UI 测试：选择 Bot 后平台选项受限；编辑 Skill 后预览展示相同排序；未保存编辑切换组合时有保护。
5. 自动化回归：同一个任务的人格快照在每个目标平台传给组合器；已有平台文章输出与旧配置等价。
6. 运行验证：根项目测试、TypeScript 检查、content-factory 测试、`automation:self-test` 与 `collector:publish --dry-run` 均通过；不把干跑或录制操作当作真实平台发布成功。
