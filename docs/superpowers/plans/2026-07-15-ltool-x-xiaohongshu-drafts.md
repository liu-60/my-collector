# Ltool X 与小红书草稿同步 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复 Ltool 小红书状态链路，并让 CLI 对 X、小红书只在取得平台草稿保存证据后返回成功结果。

**Architecture:** CLI、launcher 和扩展共享平台注册表与端口来源；X、小红书使用专用 Adapter，鉴权与草稿保存都返回结构化证据。现有微信、头条、百家号流程保持不变。

**Tech Stack:** Node.js ESM、Chrome Extension MV3、Playwright、`node:test`、WebSocket Bridge。

## Global Constraints

- 不改动 `Ltool/recordings/baijiahao-cover.edge.js` 与 `baijiahao-cover.codegen.js`。
- 不并行运行共享 Edge Profile 工作流。
- 通用 compose URL 不能充当真实草稿 URL。
- 登录或验证码只能在 Ltool Profile 中由真实会话完成。

---

### Task 1: 统一 launcher 平台与端口

**Files:**
- Modify: `content-factory/Ltool/scripts/launch-edge-ltool.js`
- Modify: `content-factory/Ltool/src/edge-ltool.js`
- Test: `content-factory/Ltool/test/edge-launch-config.test.js`

**Interfaces:**
- Consumes: `PLATFORM_REGISTRY`、`getConfig().wsPort`。
- Produces: `resolveLoginUrls(platform)`、`resolveEdgePort(args, env, config)`。

- [ ] **Step 1: Write the failing test**

```js
test('maps x, xiaohongshu and all to real login URLs and shares the configured port', () => {
  assert.deepEqual(resolveLoginUrls('xiaohongshu'), ['https://creator.xiaohongshu.com/']);
  assert.deepEqual(resolveLoginUrls('x'), ['https://x.com/login']);
  assert.equal(resolveEdgePort({}, {}, { wsPort: 9527 }), 9527);
  assert.equal(resolveEdgePort({ port: '9788' }, {}, { wsPort: 9527 }), 9788);
});
```

- [ ] **Step 2: Run RED**

Run: `node --test content-factory/Ltool/test/edge-launch-config.test.js`

Expected: FAIL because the exported resolvers do not exist.

- [ ] **Step 3: Implement the resolvers and reject unknown platform IDs**

```js
export function resolveLoginUrls(platform) {
  if (platform === 'all') return Object.values(PLATFORM_LOGIN_URLS);
  const url = PLATFORM_LOGIN_URLS[platform];
  if (!url) throw new Error(`Unsupported login platform: ${platform}`);
  return [url];
}
```

- [ ] **Step 4: Run GREEN**

Run: `node --test content-factory/Ltool/test/edge-launch-config.test.js`

Expected: PASS.

### Task 2: 专用鉴权与草稿结果契约

**Files:**
- Modify: `content-factory/Ltool/extension/sync-engine.js`
- Test: `content-factory/Ltool/test/composer-drafts.test.js`

**Interfaces:**
- Consumes: `chrome.tabs`、`chrome.scripting`、平台登录页/编辑页可见证据。
- Produces: `{ success, draftOnly, draftUrl, draftEntryUrl, draftEvidence }`。

- [ ] **Step 1: Write failing contract tests**

```js
test('rejects a composer result without persistent draft evidence', () => {
  assert.throws(() => validateDraftResult('xiaohongshu', {
    success: true,
    draftUrl: 'https://creator.xiaohongshu.com/publish/publish',
  }), /draft evidence/i);
});

test('accepts X save evidence without inventing a per-draft URL', () => {
  assert.deepEqual(validateDraftResult('x', {
    success: true,
    draftEntryUrl: 'https://x.com/compose/post',
    draftEvidence: 'unsent-post-saved',
  }).draftUrl, '');
});
```

- [ ] **Step 2: Run RED**

Run: `node --test content-factory/Ltool/test/composer-drafts.test.js`

Expected: FAIL because `validateDraftResult` and dedicated adapters are missing.

- [ ] **Step 3: Implement minimal dedicated adapters**

```js
if (platformId === 'xiaohongshu') return new XiaohongshuAdapter(platform);
if (platformId === 'x') return new XAdapter(platform);
```

`XAdapter` must fill the composer, close it, choose Save, and require the visible unsent-post save state. `XiaohongshuAdapter` must require a visible saved state plus either a note ID/final edit URL; otherwise it throws.

- [ ] **Step 4: Run GREEN**

Run: `node --test content-factory/Ltool/test/composer-drafts.test.js`

Expected: PASS without changing other platform tests.

### Task 3: CLI 输出真实草稿证据

**Files:**
- Modify: `content-factory/Ltool/bin/ltool.js`
- Modify: `content-factory/Ltool/scripts/launch-edge-ltool.js`
- Test: `content-factory/Ltool/test/cli-draft-output.test.js`

**Interfaces:**
- Consumes: Adapter 的 `draftUrl/draftEntryUrl/draftEvidence`。
- Produces: CLI `OK/FAIL` 行与 JSON 可解析结果。

- [ ] **Step 1: Write failing output tests**

```js
test('does not print the generic Xiaohongshu compose URL as a draft URL', () => {
  assert.match(formatSyncResult({ platform: 'xiaohongshu', success: false, error: 'draft evidence missing' }), /^FAIL/);
});
```

- [ ] **Step 2: Run RED**

Run: `node --test content-factory/Ltool/test/cli-draft-output.test.js`

Expected: FAIL because formatting is still inline.

- [ ] **Step 3: Extract formatter and print evidence fields**

```js
export function formatSyncResult(item) {
  const url = item.draftUrl || item.draftEntryUrl || '';
  const evidence = item.draftEvidence ? ` evidence=${item.draftEvidence}` : '';
  return `${item.success ? 'OK' : 'FAIL'} ${item.platform} ${url}${evidence}${item.error ? ` ${item.error}` : ''}`.trim();
}
```

- [ ] **Step 4: Run focused and full tests**

Run: `npm --prefix content-factory test`

Expected: all Ltool tests PASS.

### Task 4: 真实链路验证

**Files:**
- Create at runtime only: a one-document sync directory under `.self-test/`.
- Update from live evidence only: `content-factory/AGENTS.md` pitfall list.

**Interfaces:**
- Consumes: Ltool Profile login state and one test document.
- Produces: X、小红书保存证据与草稿入口/地址。

- [ ] **Step 1: Start the Ltool Profile on the configured bridge port**

Run: `npm --prefix content-factory run edge:ltool -- --platform all --port 9527`

Expected: correct X and 小红书 login pages open; status distinguishes extension connection from auth.

- [ ] **Step 2: Verify status**

Run: `npm --prefix content-factory run ltool -- status --timeout 30000`

Expected: X、小红书 show their actual authenticated state.

- [ ] **Step 3: Sync one document**

Run: `npm --prefix content-factory run ltool -- sync-doc "C:\Users\Administrator\Documents\my-collector\.self-test\x-xhs-cli" --platforms x,xiaohongshu --timeout 180000 --skip-cover-upload true`

Expected: each `OK` line includes save evidence; no generic compose URL is labeled as a unique draft URL.

