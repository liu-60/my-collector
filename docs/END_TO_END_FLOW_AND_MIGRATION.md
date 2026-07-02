# Telegram 内容采集发布平台全链路与迁移说明

更新时间：2026-07-02

## 1. 当前链路

1. 用户给 Telegram Bot `@liuling2760_bot` 发送链接。
2. `npm run receiver` 轮询 Bot API，提取消息中的 URL。
3. 后端写入 Redis：
   - 编号由后端自增生成，以 Redis 里已经分配过的最大编号为基准。
   - 删除记录不会回收编号。
   - 初始状态为 `unprocessed`。
4. receiver 在同一进程内调用自动化队列 drain，不依赖 `spawn npm run automation:drain`。
5. 自动化 runner 按编号顺序处理：
   - 状态改为 `processing`。
   - 采集原文和图片到 `MAIN_DOC_ROOT\<编号>\old`。
   - 调用 LLM 生成新 Markdown 和 50 字以内图片提示词。
   - 调用 `gpt-image-2` 生成封面到 `MAIN_DOC_ROOT\<编号>\new\generated-cover.png`。
   - new 目录中文档和图片都存在后，状态进入 `pending_publish`。
6. `autoPublishEnabled=true` 时自动调用发布服务。
7. 发布服务按系统设置中启用的平台串行执行，默认顺序为微信公众号、头条号、百家号。
8. 每个平台通过 `CONTENT_FACTORY_DIR` 指向的 content-factory 项目脚本执行。
9. 发布成功后写回 Redis：
   - `status=published`
   - `publishResults[]`
   - `publishUrl`
   - `publishedAt`

## 2. 单命令启动

在 `C:\Users\Administrator\Documents\my-collector` 执行：

```powershell
npm run dev:all
```

这条命令会启动：

- 持久化 Redis：数据目录为项目下 `.redis`，启用 AOF 和 RDB。
- Next.js 开发服务。
- Telegram 接收器。
- Edge 远程调试端口 `9222`。
- cloudflared 公网映射。

不依赖 Docker。新设备需要先安装本机版 `redis-server` 并加入 PATH。

常用参数：

```powershell
npm run dev:all -- -NoTunnel
npm run dev:all -- -NoEdge
```

日志位置：

```text
C:\Users\Administrator\Documents\my-collector\logs
```

## 3. 页面路由

- `/dashboard`：采集看板，主要展示未发布数据，支持状态筛选、删除、上传图片、生成图片、发布、输出源查看、清空已发布数据。
- `/prompts`：提示词模块，维护所有请求 LLM 前使用的提示词。
- `/logs`：LLM 调用日志，查看请求消息、返回摘要、错误和耗时。
- `/settings`：系统设置，维护 LLM、图片生成、content-factory、发布平台和自动发布开关。

左侧导航栏支持收起；桌面端滚动页面时保持在视口内，移动端使用抽屉导航。

## 4. 关键配置

`.env.local` 仍可作为默认配置来源，页面保存后的配置会写入 Redis 并优先使用。

```env
TELEGRAM_BOT_TOKEN=<Telegram Bot Token>
REDIS_URL=redis://localhost:6379
MAIN_DOC_ROOT=C:\Users\Administrator\Desktop\main-doc

DEEPSEEK_API_BASE_URL=https://eaichat.ctyun.cn/ai/platform/v2/cp
DEEPSEEK_MODEL=DeepSeek-V4
DEEPSEEK_API_KEY=<DeepSeek API Key>

IMAGE_API_BASE_URL=https://api.x6m6x.com/v1
IMAGE_MODEL=gpt-image-2
IMAGE_API_KEY=<Image API Key>
IMAGE_GENERATION_ENABLED=true

AUTO_PUBLISH_ENABLED=true
CONTENT_FACTORY_DIR=C:\Users\Administrator\Documents\content-factory
PUBLISH_PLATFORMS=wechat,toutiao,baijiahao
```

content-factory 扩展配置：

```json
{
  "wsPort": 9527,
  "token": "<Ltool extension token>",
  "requestTimeoutMs": 360000
}
```

不要把 `.env.local`、`.ltool/config.json`、Redis dump、发布平台 Cookie 或任何 API Key 提交到代码仓库。

## 5. 数据与清理

主产物目录：

```text
C:\Users\Administrator\Desktop\main-doc\<编号>
```

目录结构：

```text
<编号>
├─ old
│  ├─ 原始 Markdown
│  └─ images
└─ new
   ├─ 改写后的 Markdown
   └─ generated-cover.png
```

采集看板的“清空已发布”会删除 `status=published` 的 Redis 记录和对应编号文件夹，但不会回收已经分配过的编号。

安全验证接口：

```powershell
Invoke-RestMethod -Method Delete "http://localhost:3000/api/items/published?dryRun=1"
```

`dryRun=1` 只返回将要删除的记录和路径，不删除文件。

## 6. content-factory 验证

在 `C:\Users\Administrator\Documents\content-factory`：

```powershell
npm install
node -e "import('./Ltool/src/config.js').then(({setToken})=>setToken('<Ltool extension token>'))"
```

验证 Edge 扩展连接和平台登录：

```powershell
node --input-type=module -e "import { ExtensionBridge } from './Ltool/src/bridge.js'; import { getConfig } from './Ltool/src/config.js'; const c=getConfig(); const b=new ExtensionBridge({port:c.wsPort,token:c.token,requestTimeoutMs:90000}); await b.start(); await b.waitForConnection(60000); console.log(await b.request('listPlatforms',{forceRefresh:true})); await b.stop();"
```

单平台发布测试：

```powershell
npm run collector:publish -- --dir "C:\Users\Administrator\Desktop\main-doc\<编号>\new" --platform toutiao --timeout 600000
npm run collector:publish -- --dir "C:\Users\Administrator\Desktop\main-doc\<编号>\new" --platform baijiahao --timeout 300000
```

## 7. 新设备迁移

1. 安装 Node.js、Redis、Microsoft Edge、cloudflared。
2. 复制或拉取：
   - `C:\Users\Administrator\Documents\my-collector`
   - `C:\Users\Administrator\Documents\content-factory`
3. 两个项目分别执行 `npm install`。
4. 创建 `C:\Users\Administrator\Desktop\main-doc`。
5. 配置 `my-collector\.env.local`。
6. 配置 `C:\Users\Administrator\.ltool\config.json`，并在 Edge 启用 Ltool Sync Bridge 扩展。
7. 用 Edge 登录微信公众号、头条号、百家号。
8. 执行扩展连接验证，确认三个平台 `isAuthenticated=true`。
9. 在 my-collector 执行 `npm run dev:all`。
10. 打开 `/settings` 检查模型、图片生成、发布平台和 content-factory 目录。
11. 打开 `/prompts` 检查提示词。
12. 给 Bot 发送一条链接，观察：
    - `/dashboard` 出现新编号。
    - 状态从 `unprocessed` 到 `processing`，再到 `pending_publish` 或 `published`。
    - `main-doc\<编号>\old` 和 `new` 生成文件。
    - `/logs` 出现 LLM 调用记录。
    - 输出源中出现各平台发布地址。

## 8. 排障要点

- 修复触发自动化问题时，必须验证真实链路：Telegram update -> Redis 写入 -> receiver 调用 drain -> 状态 processing -> 产物生成 -> 发布结果写回。
- 不要只验证目标脚本能手动运行。
- 如果头条号或百家号脚本卡住，优先确认 Edge 远程调试端口：

```powershell
node --input-type=module -e "console.log(await (await fetch('http://127.0.0.1:9222/json/version')).json())"
```

- 如果某个平台部分成功后失败，发布 API 支持续跑：已成功的平台会跳过，只跑缺失平台。
- 本机默认 `next build` 的 Turbopack TypeScript worker 可能 OOM；生产构建验证建议使用：

```powershell
$env:NODE_OPTIONS='--max-old-space-size=4096'
npx next build --webpack
```
