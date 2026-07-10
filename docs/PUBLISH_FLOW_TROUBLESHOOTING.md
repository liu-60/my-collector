# 发布流程排障记录

更新时间：2026-07-09

## 本次结论

示例输入源：

```text
https://x.com/openai/status/2074704958419792299?s=52
```

发布流程本身已经跑到 Ltool/Playwright 层：

- 微信公众号：`qr-ready` 只表示二维码截图已生成并回传 Telegram；浏览器必须继续保持打开，扫码和管理员确认后达到 `confirmed` 才算发布成功。
- 头条：Ltool bridge 和 Edge 扩展已启动，失败点是头条后台未登录。
- 百家号：Ltool bridge 和 Edge 扩展已启动，失败点是百家号后台未登录。

因此本次自动发布失败不是采集、LLM、封面文件或固定端口导致，而是头条/百家号登录态缺失。

## 登录态持久化

发布脚本使用的是 `content-factory\.playwright\ltool-edge-profile`，不是普通 Edge 默认 profile。普通 Edge 已登录不等于 Ltool 发布 profile 已登录。

如果当前 `npm run dev:all` 打开的 Edge 已经登录各平台，执行：

```powershell
npm run content-factory:save-login
```

该命令会从 `http://127.0.0.1:9222` 读取当前 Edge cookies/localStorage，并保存到：

```text
C:\Users\Administrator\Documents\content-factory\.playwright\ltool-edge-state.json
```

之后 Ltool 发布脚本默认会恢复这份 state。需要禁用恢复时再显式设置：

```powershell
$env:LTOOL_EDGE_RESTORE_STATE='false'
```

如果 9222 端口不是当前 Edge 调试端口，可以指定：

```powershell
npm --prefix content-factory run edge:save-login -- --cdp-url http://127.0.0.1:9222
```

如果保存命令提示无法连接 `127.0.0.1:9222`，说明当前 Edge 不是可调试窗口。执行：

```powershell
npm run content-factory:login
```

它会打开使用 Ltool 发布 profile 的 Edge 窗口，并同时打开头条、百家号、微信公众号。登录完成后回到终端按 Enter，脚本会保存登录态。

`npm run dev:all` 后续也会使用同一个 Ltool Edge profile 启动调试窗口，避免普通 Edge profile 和发布 profile 不一致。

## 修复点

`my-collector` 调用 `content-factory` 时不能使用只看退出码的黑盒结果。`collector-publish.js` 会输出结构化行：

```text
COLLECTOR_PUBLISH_RESULT {...}
```

父进程必须优先解析这行，即使子进程退出码不是 `0`，否则可视化日志会退化成 Node stack，掩盖真正的平台失败原因。

`content-factory` 也必须给每次 workflow 分配空闲 Ltool bridge 端口，避免复用固定 `9527/9528` 时遇到 `EADDRINUSE`。

平台发布成功态必须来自页面可观测结果，不能由“点击过发布按钮”自证成功：

- 头条必须看到 `发布成功`、`提交成功` 或 `审核中` 等平台文案。
- 百家号必须看到 `提交成功`、`审核中`、`发布状态`、`发布成功` 或 `已进入审核` 等平台文案。
- 等待平台成功态超时必须失败，不能吞掉超时后继续标记 `submitted`。

`/logs` 的列表消息只展示摘要；完整 Ltool stdout/stderr 会保存在 task log `details` 字段，后续定位 Playwright 步骤时看 `details`。

## 复现和验证命令

只走发布流程，不重新采集、不调用 LLM：

```powershell
node C:\Users\Administrator\Documents\content-factory\Ltool\scripts\collector-publish.js --dir C:\Users\Administrator\Desktop\main-doc\15\new --platform toutiao --timeout 120000
node C:\Users\Administrator\Documents\content-factory\Ltool\scripts\collector-publish.js --dir C:\Users\Administrator\Desktop\main-doc\15\new --platform baijiahao --timeout 120000
node C:\Users\Administrator\Documents\content-factory\Ltool\scripts\collector-publish.js --dir C:\Users\Administrator\Desktop\main-doc\15\new --platform wechat --timeout 180000
```

这些命令要顺序执行，不要并发执行。多个 Ltool workflow 会共享同一个 Edge profile，并发启动可能让 Playwright 报 `Target page, context or browser has been closed`，这不是平台发布失败本身。

预期：

- 头条未登录时返回：`Not logged in. Opened login page: https://mp.toutiao.com/`
- 百家号未登录时返回：`Baijiahao is not logged in`
- 微信二维码截图是中间事件：`qr-ready -> telegram-notified -> wait-confirmation -> confirmed`。二维码回传后继续等待约 30 分钟。

从 `my-collector` 父层验证错误聚合：

```powershell
$env:REDIS_URL='redis://127.0.0.1:6379'
$env:CONTENT_FACTORY_DIR='C:\Users\Administrator\Documents\content-factory'
npx tsx -
```

脚本内调用：

```ts
import { publishWithContentFactory } from './src/lib/publisher.ts';
import { getRedisClient } from './src/lib/redis.ts';

try {
  await publishWithContentFactory('C:/Users/Administrator/Desktop/main-doc/15/new', {
    platforms: ['toutiao', 'baijiahao'],
  });
} finally {
  const redis = await getRedisClient();
  await redis.quit();
}
```

注意：临时 `tsx` 验证脚本如果调用了 `getRedisClient()`，结束前必须 `redis.quit()`，否则进程会因为 Redis 连接仍打开而不退出，看起来像发布流程卡住。

## 排障顺序

1. 先看 `/logs` 最新的 `publish:*` 平台日志，不要只看最终 `status=failed`。
2. 如果日志出现 Node stack，优先检查父进程是否解析了 `COLLECTOR_PUBLISH_RESULT`。
3. 如果出现 `EADDRINUSE`，检查 `collector-publish.js` 是否传入动态 `--port`。
4. 如果平台日志是 `Not logged in`，先在 Edge/Ltool profile 里完成对应平台登录，再重跑发布。
5. 微信的 `qr-ready` 不是完成态；二维码回传后保持浏览器打开并等待 `confirmed`，超时或页面关闭都应明确失败。
6. 临时 `tsx` 验证脚本如果打开 Redis 连接，结束前必须 `await redis.quit()`，否则验证进程不会退出，容易被误判成发布卡住。
