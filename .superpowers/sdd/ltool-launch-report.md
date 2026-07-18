# Ltool launcher Task 1 实现报告

## 范围

- 仅修改 `Ltool/scripts/launch-edge-ltool.js`、`Ltool/src/edge-ltool.js`。
- 新增 `Ltool/test/edge-launch-config.test.js`。
- 未启动 Edge，未访问共享 Profile。
- 未改动既有用户文件 `Ltool/recordings/baijiahao-cover.edge.js` 与 `baijiahao-cover.codegen.js`。

## 实现

- `resolveLoginUrls(platform)`：覆盖注册表中的全部平台，并兼容 `wechat -> weixin`；`all` 按注册表展开并去重；未知 ID 直接报错，不再把任意字符串当 URL。
- `resolveEdgePort(args, env, config)`：优先级为 `--port`、`LTOOL_EDGE_WS_PORT`、`config.wsPort`、最终兼容默认值；同时拒绝非法端口。
- launcher 将解析后的同一个端口传给 `launchEdgeWithLtool`，扩展配置由既有 `seedLtoolSettings` 使用该端口。
- `resolveRestoreState(env)`：仅 `LTOOL_EDGE_RESTORE_STATE=true` 时恢复状态，默认不恢复。

## TDD 证据

### RED

命令：`node --test Ltool/test/edge-launch-config.test.js`

结果：退出码 1；ESM 明确报告 `edge-ltool.js does not provide an export named 'resolveEdgePort'`，符合“解析函数尚未实现”的预期失败。

### GREEN

命令：`node --test Ltool/test/edge-launch-config.test.js`

结果：退出码 0；4/4 通过：

- X/小红书/现有平台/all 登录 URL 映射；
- 未知平台拒绝；
- CLI/env/config 端口优先级；
- 默认不恢复状态。

### 回归检查

- `node --check Ltool/scripts/launch-edge-ltool.js`：通过。
- `node --check Ltool/src/edge-ltool.js`：通过。
- `npm test`：本任务测试和其余 15 项均通过；全量命令退出码 1，唯一失败来自并行任务刚新增但尚未实现的 `Ltool/test/composer-drafts.test.js`（缺少 `validateDraftResult` 导出），与本任务改动无关，待对应 Task 2 完成后重跑。

## 自审

- 变更为纯解析与 launcher 接线，没有浏览器副作用。
- 保留原有平台 URL，补齐 X、小红书及注册表中的其他平台。
- 没有扩展为通用 URL 输入，避免未知平台静默成功。
- 没有改动录制文件或其他工作流。
