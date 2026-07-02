# Telegram 内容采集发布平台全链路与迁移说明

更新时间：2026-07-02

## 1. 当前链路

1. Telegram 用户给 `@liuling2760_bot` 发送链接。
2. `npm run receiver` 轮询 Bot API，提取消息里的 URL。
3. 后端写入 Redis：
   - 自增编号：以 Redis 全量已有数据最大编号为基准。
   - 状态：`unprocessed`。
   - 来源：`x`、`wechat`、`third_party`。
4. receiver 在同一进程内调用 `drainAutomationQueue()`，不是 spawn 外部脚本。
5. automation runner 加锁，按编号顺序处理：
   - 状态改为 `processing`。
   - 采集原文和图片到 `C:\Users\Administrator\Desktop\main-doc\<编号>\old`。
   - 调用 DeepSeek 生成新文章和图片提示词。
   - 调用 `gpt-image-2` 生成封面到 `...\<编号>\new\generated-cover.png`。
   - new 目录中文档和图片都存在后，状态进入 `pending_publish`。
6. `AUTO_PUBLISH_ENABLED=true` 时自动调用发布服务。
7. 发布服务按配置平台串行执行：`wechat -> toutiao -> baijiahao`。
8. 每个平台通过 `C:\Users\Administrator\Documents\content-factory` 的 `collector:publish` 脚本执行。
9. 发布成功后写回 Redis：
   - `status=published`
   - `publishPlatform=wechat,toutiao,baijiahao`
   - `publishResults[]`
   - `publishUrl`

## 2. 已验证结果

真实 Telegram 接收记录：

- #18：`https://x.com/xamto_ai/status/2071979325339947026?s=52`
- 接收日志：`Update 175917403: saved 1 link(s).`
- 自动触发日志：`Automation drain triggered in receiver process.`
- 自动处理日志：`Processing #18 ...`，随后 `Publishing #18: wechat,toutiao,baijiahao`
- 当前 Redis 状态：`published`
- 产物目录：`C:\Users\Administrator\Desktop\main-doc\18`
- 发布结果：
  - 微信公众号：已生成编辑地址。
  - 头条号：`https://mp.toutiao.com/profile_v4/graphic/publish?pgc_id=7657792529161372160`
  - 百家号：`https://baijiahao.baidu.com/builder/rc/edit?type=news&article_id=1869578332542430002&is_pay_training_camp=`

说明：#18 第一次自动发布时头条扩展请求超时，微信已成功；修复后通过发布 API 续跑，仅补齐缺失的头条和百家号，没有重复发布微信。

## 3. 核心配置

`C:\Users\Administrator\Documents\my-collector\.env.local`：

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

`C:\Users\Administrator\.ltool\config.json`：

```json
{
  "wsPort": 9527,
  "token": "<Ltool extension token>",
  "requestTimeoutMs": 360000
}
```

不要把 `.env.local`、`.ltool/config.json`、Redis dump 或发布账号 Cookie 提交到代码仓库。

## 4. 本机启动步骤

在 `C:\Users\Administrator\Documents\my-collector`：

```powershell
redis-server --port 6379
npm install
npm run dev
npm run receiver
npm run tunnel
```

Edge 需要用远程调试端口启动，供头条/百家号封面上传和发布确认使用：

```powershell
Get-Process msedge -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Process "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" -ArgumentList @(
  "--remote-debugging-port=9222",
  "--no-first-run",
  "https://mp.toutiao.com/",
  "https://baijiahao.baidu.com/",
  "https://mp.weixin.qq.com/"
)
```

当前 quick tunnel 地址：

```text
https://xbox-forms-responsibility-twins.trycloudflare.com
```

Cloudflare quick tunnel 地址可能变化；迁移或重启后以 `cloudflared tunnel --url http://localhost:3000` 输出为准。

## 5. content-factory 启动和验证

在 `C:\Users\Administrator\Documents\content-factory`：

```powershell
npm install
node -e "import('./Ltool/src/config.js').then(({setToken})=>setToken('<Ltool extension token>'))"
```

验证扩展连接和平台登录：

```powershell
node --input-type=module -e "import { ExtensionBridge } from './Ltool/src/bridge.js'; import { getConfig } from './Ltool/src/config.js'; const c=getConfig(); const b=new ExtensionBridge({port:c.wsPort,token:c.token,requestTimeoutMs:90000}); await b.start(); await b.waitForConnection(60000); console.log(await b.request('listPlatforms',{forceRefresh:true})); await b.stop();"
```

单平台发布测试：

```powershell
npm run collector:publish -- --dir "C:\Users\Administrator\Desktop\main-doc\<编号>\new" --platform toutiao --timeout 600000
npm run collector:publish -- --dir "C:\Users\Administrator\Desktop\main-doc\<编号>\new" --platform baijiahao --timeout 300000
```

## 6. 迁移到新设备

1. 安装 Node.js、Redis、Microsoft Edge、cloudflared。
2. 复制或拉取两个项目：
   - `C:\Users\Administrator\Documents\my-collector`
   - `C:\Users\Administrator\Documents\content-factory`
3. 两个项目分别执行 `npm install`。
4. 创建 `C:\Users\Administrator\Desktop\main-doc`。
5. 配置 `my-collector\.env.local`。
6. 配置 `C:\Users\Administrator\.ltool\config.json`，并在 Edge 中安装/启用 Ltool Sync Bridge 扩展。
7. 用 Edge 登录微信公众号、头条号、百家号。
8. 通过上面的扩展连接命令确认三平台 `isAuthenticated=true`。
9. 启动 Redis、Next dev、receiver、cloudflared。
10. 在 Telegram 给 bot 发送一条链接，观察新编号：
    - Redis/列表出现记录。
    - 当前任务模块显示处理中。
    - `main-doc\<编号>\old` 和 `new` 生成文件。
    - 状态最终为 `published`。

## 7. 排障要点

- 修改 receiver、automation runner、HTTP、LLM、发布服务后，必须重启 `npm run receiver`，否则旧进程不会加载新代码。
- 触发自动化类问题必须验证真实链路：Telegram update -> Redis 写入 -> receiver 调用 drain -> 状态 processing -> 产物生成 -> 发布结果写回。
- 如果头条或百家号脚本突然卡住，优先重启 Edge 并确认 9222：
  ```powershell
  node --input-type=module -e "console.log(await (await fetch('http://127.0.0.1:9222/json/version')).json())"
  ```
- 如果某个平台部分成功后失败，采集平台发布 API 支持续跑：已成功的平台会跳过，只跑缺失平台。
- 默认 `next build` 在本机 Turbopack TypeScript worker 可能 OOM；生产构建验证使用：
  ```powershell
  $env:NODE_OPTIONS='--max-old-space-size=4096'
  npx next build --webpack
  ```
