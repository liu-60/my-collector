# My Collector

本机内容接收平台：Telegram bot 接收链接消息，写入 Redis，Next.js 可视化展示采集记录。

## 启动

```powershell
npm install
npm run dev
npm run receiver
npm run automation
```

当前 Windows 环境的 Node 直连 Telegram API 会命中异常 DNS/网络路径，receiver 已固定使用 Windows 系统 HTTP 栈访问 Bot API。

自动化 worker 会按记录编号顺序处理“未处理”记录。产物目录：

```text
C:\Users\Administrator\Desktop\main-doc\<编号>\old
C:\Users\Administrator\Desktop\main-doc\<编号>\new
```

`old` 存放采集到的原始 Markdown 和图片，`new` 存放 DeepSeek 生成的新 Markdown 与上传/生成的图片。`new` 目录同时存在 Markdown 和图片时，记录状态会自动变为“待发布”。

自测命令：

```powershell
npm run automation:self-test
```

Redis 默认连接 `redis://localhost:6379`。本机已通过 winget 安装 `redis-windows`，也可以用仓库内的 Docker 配置启动：

```powershell
docker compose up -d redis
```

## 验收

1. 打开 `http://localhost:3000`。
2. 向 `@liuling2760_bot` 发送包含链接的消息。
3. 页面会自动刷新，展示链接地址、平台来源、采集时间、流转状态和产物地址。

环境变量在 `.env.local`，示例见 `.env.example`。`.env.local` 已被 `.gitignore` 忽略。
