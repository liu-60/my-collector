# my-collector + content-factory 一站式运行说明

本文说明如何把 `content-factory` 作为 `my-collector` 的本地子项目使用，并通过一条命令启动采集、自动化、发布依赖。

## 目录关系

推荐目录：

```text
C:\Users\Administrator\Documents\my-collector
C:\Users\Administrator\Documents\my-collector\content-factory  ->  C:\Users\Administrator\Documents\content-factory
```

`content-factory` 是独立仓库，不提交进 `my-collector`。本项目通过 Windows junction 把它挂到 `my-collector\content-factory`，方便配置、启动和排查。

首次执行：

```powershell
npm run content-factory:link
```

如果 content-factory 不在默认兄弟目录，可指定路径：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/link-content-factory.ps1 -Source C:\path\to\content-factory
```

## 一站式启动

```powershell
npm run dev:all
```

启动脚本会检查并启动：

- Redis，默认端口 `6379`
- Next.js 控制台，默认端口 `3000`
- Telegram receiver
- Cloudflare tunnel，若本机已安装 `cloudflared`
- Edge 调试窗口，用于登录头条、百家号、微信公众号
- content-factory 发布入口 `Ltool\scripts\collector-publish.js`

停止整套本地栈：

```powershell
npm run dev:stop
```

等价别名：

```powershell
npm run stack:start
npm run stack:stop
```

## 发布前登录要求

自动发布依赖 Edge/Ltool profile 中的平台登录态。发布前打开 `npm run dev:all` 拉起的 Edge 窗口，确认以下页面已登录：

- `https://mp.toutiao.com/`
- `https://baijiahao.baidu.com/`
- `https://mp.weixin.qq.com/`

也可以在 `content-factory` 中单独启动 Ltool 登录窗口：

```powershell
npm --prefix content-factory run edge:ltool
```

发布失败时优先看 `my-collector` 的 `/logs` 页面。关键步骤会显示为：

- `telegram-received`
- `capture`
- `article-llm`
- `image-generation`
- `publish:toutiao`
- `publish:baijiahao`
- `publish:wechat`
- `telegram-callback`

## 单平台排查

使用已生成的文章目录单独验证某个平台：

```powershell
npm --prefix content-factory run collector:publish -- --dir C:\Users\Administrator\Desktop\main-doc\<编号>\new --platform toutiao
npm --prefix content-factory run collector:publish -- --dir C:\Users\Administrator\Desktop\main-doc\<编号>\new --platform baijiahao
npm --prefix content-factory run collector:publish -- --dir C:\Users\Administrator\Desktop\main-doc\<编号>\new --platform wechat
```

`collector-publish.js` 会为每次调用分配空闲的 Ltool bridge 端口，避免固定 `9527/9528` 残留导致 `EADDRINUSE`。

## 当前成功标准

按照当前产品要求：

- 头条：需要达到 `submitted` 或 `success-or-review`
- 百家号：需要达到 `submitted`、`scheduled` 或 `success-or-review`
- 微信公众号：二维码截图为 `qr-ready` 中间事件并立即回传 Telegram；浏览器继续保持打开，扫码/管理员确认后达到 `confirmed` 才成功，等待时间约 30 分钟

微信二维码截图会通过 Telegram bot 回传到原消息所在 chat。

## 自测命令

修改发布链路后至少运行：

```powershell
npm run typecheck
npm run automation:self-test
node --check content-factory\Ltool\scripts\collector-publish.js
node --check content-factory\Ltool\scripts\workflow-toutiao-edge.js
node --check content-factory\Ltool\scripts\workflow-baijiahao-edge.js
node --check content-factory\Ltool\scripts\workflow-wechat-edge.js
```

真实链路验证建议：

```powershell
npm run dev:all
```

然后把链接发送给 Telegram bot，在 `/logs` 中确认：

```text
telegram-received -> capture -> article-llm -> image-generation -> publish:* -> telegram-callback
```

若失败，先看 `/logs` 中的平台级错误；content-factory 的平台脚本错误要在 `C:\Users\Administrator\Documents\content-factory` 内修复。
