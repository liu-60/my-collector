# Telegram 内容接收平台

本项目使用 Next.js + Redis 接收 Telegram Bot 链接消息，并按编号顺序自动完成采集、改写、图片生成、上传图片、待发布和发布回写。

## 启动

```powershell
npm install
npm run dev
npm run receiver
```

面板地址：

```text
http://localhost:3000
```

公网临时访问：

```powershell
npm run tunnel
```

命令输出中的 `https://*.trycloudflare.com` 即公网面板地址，可用于打开采集面板和上传图片。

## 目录规则

记录编号由后端 Redis 自增生成，前端不传编号。产物按编号存入：

```text
C:\Users\Administrator\Desktop\main-doc\<编号>\old
C:\Users\Administrator\Desktop\main-doc\<编号>\new
```

`old` 保存采集到的原始 Markdown 和图片，`new` 保存 LLM 生成的新 Markdown、上传图片或图片模型生成图。`new` 中同时存在 Markdown 和图片时，记录状态会标记为 `待发布`。

## 配置

配置可在面板的系统设置中维护，也会从 `.env.local` 初始化：

- LLM：`LLM_API_BASE_URL`、`LLM_MODEL`、`LLM_API_KEY`
- 图片生成：`IMAGE_API_BASE_URL`、`IMAGE_MODEL`、`IMAGE_API_KEY`、`IMAGE_GENERATION_ENABLED`
- 发布：`CONTENT_FACTORY_DIR`、`PUBLISH_PLATFORM`

密钥接口会做脱敏返回；如需替换密钥，在系统设置里重新填写完整值。
当前图片服务 `/v1/models` 返回的可用图片模型为 `gpt-image-2`，配置中应使用这个实际模型 ID。

## 发布

采集平台通过 `C:\Users\Administrator\Documents\content-factory` 的 `collector:publish` 脚本发布当前编号 `new` 目录里的文档和封面图。发布成功后，返回地址会写入当前记录并在面板展示。

支持 dry-run 自测：

```powershell
npm --prefix C:\Users\Administrator\Documents\content-factory run collector:publish -- --dir C:\Users\Administrator\Desktop\main-doc\<编号>\new --dry-run
```

## 自测

```powershell
npm run typecheck
npm run build
npm audit --audit-level=moderate
npm run automation:self-test
```

发送链接到 Telegram Bot 后，receiver 会写入 Redis 并直接触发自动化 drain。记录会从 `未处理` 进入 `处理中`，完成采集、LLM 改写和图片生成后进入 `待发布`。
