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
C:\Users\Administrator\Desktop\main-doc\<编号>\platforms\<平台>
```

`old` 只保存一次采集得到的原始 Markdown 和图片。每个启用平台使用独立的 `platforms/<平台>` 目录保存该平台的 Markdown、封面与发布清单，平台间不得复用或回退到其他平台的产物。历史记录的 `new` 目录仍可读取，但新任务不再以它作为平台产物来源。

## 配置

配置可在面板的系统设置中维护，也会从 `.env.local` 初始化：

- LLM：`LLM_API_BASE_URL`、`LLM_MODEL`、`LLM_API_KEY`
- 图片生成：`IMAGE_API_BASE_URL`、`IMAGE_MODEL`、`IMAGE_API_KEY`、`IMAGE_GENERATION_ENABLED`
- 发布：`CONTENT_FACTORY_DIR`、`PUBLISH_PLATFORMS`（逗号分隔）

密钥接口会做脱敏返回；如需替换密钥，在系统设置里重新填写完整值。
当前图片服务 `/v1/models` 返回的可用图片模型为 `gpt-image-2`，配置中应使用这个实际模型 ID。

## 发布

采集平台通过 `C:\Users\Administrator\Documents\content-factory` 的 `collector:publish` 脚本逐个平台发布各自目录里的文档和封面图。当前已接入微信公众号、头条号和百家号；小红书、哔哩哔哩和 X 只有配置、提示词与独立产物能力，启用后会在发布阶段明确返回“录入脚本尚未接入”，不会伪造成功。接入新平台时必须补齐 `content-factory` 适配器、真实录入流程及发布成功证据。

支持 dry-run 自测：

```powershell
npm --prefix C:\Users\Administrator\Documents\content-factory run collector:publish -- --dir C:\Users\Administrator\Desktop\main-doc\<编号>\platforms\<平台> --platform <平台> --dry-run
```

## 自测

```powershell
npm run typecheck
npm run build
npm audit --audit-level=moderate
npm run automation:self-test
```

发送链接到 Telegram Bot 后，receiver 会写入 Redis 并直接触发自动化 drain。记录会从 `未处理` 进入 `处理中`，完成采集、LLM 改写和图片生成后进入 `待发布`。

## 发布维护规范

平台标题、封面降级、浏览器预校验、微信二维码确认、流程录制和测试数据清理的维护规则见 [多平台发布架构与维护规范](docs/PLATFORM_PUBLISHING_ARCHITECTURE.md)。修改平台 Playwright 动作前必须先取得失败证据或重新录制，不能用通用按钮猜测代替真实人工流程。
