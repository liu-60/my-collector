"use client";

import { ChangeEvent, useEffect, useMemo, useState } from "react";
import { sourceLabel } from "@/lib/source";
import type { CollectorItem, ItemStatus } from "@/lib/types";

const statusLabels: Record<ItemStatus, string> = {
  unprocessed: "未处理",
  processing: "处理中",
  completed: "已完成",
  pending_publish: "待发布",
  failed: "失败",
};

export default function Home() {
  const [items, setItems] = useState<CollectorItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState("");
  const [lastUpdatedAt, setLastUpdatedAt] = useState("");
  const [savingPrompt, setSavingPrompt] = useState(false);

  async function loadItems() {
    const response = await fetch("/api/items", { cache: "no-store" });

    if (!response.ok) {
      throw new Error(`加载失败: ${response.status}`);
    }

    const data = (await response.json()) as { items: CollectorItem[] };
    setItems(data.items);
    setLastUpdatedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
    setError("");
  }

  async function loadPrompt() {
    const response = await fetch("/api/prompt", { cache: "no-store" });
    const data = (await response.json()) as { prompt: string };
    setPrompt(data.prompt);
  }

  useEffect(() => {
    loadItems().catch(reportError);
    loadPrompt().catch(reportError);

    const timer = window.setInterval(() => {
      loadItems().catch(reportError);
    }, 3000);

    return () => window.clearInterval(timer);
  }, []);

  const summary = useMemo(() => {
    return items.reduce(
      (acc, item) => {
        acc.total += 1;
        acc[item.status] += 1;
        return acc;
      },
      { total: 0, unprocessed: 0, processing: 0, completed: 0, pending_publish: 0, failed: 0 },
    );
  }, [items]);

  async function savePrompt() {
    setSavingPrompt(true);

    try {
      const response = await fetch("/api/prompt", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });

      if (!response.ok) {
        throw new Error(`保存提示词失败: ${response.status}`);
      }
    } catch (saveError) {
      reportError(saveError);
    } finally {
      setSavingPrompt(false);
    }
  }

  async function deleteItem(id: string) {
    const response = await fetch(`/api/items/${id}`, { method: "DELETE" });

    if (!response.ok) {
      throw new Error(`删除失败: ${response.status}`);
    }

    await loadItems();
  }

  async function uploadImage(id: string, event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    const form = new FormData();
    form.append("image", file);
    const response = await fetch(`/api/items/${id}/image`, {
      method: "POST",
      body: form,
    });

    if (!response.ok) {
      throw new Error(`上传失败: ${response.status}`);
    }

    await loadItems();
  }

  function reportError(loadError: unknown) {
    setError(loadError instanceof Error ? loadError.message : "操作失败");
  }

  return (
    <main className="shell">
      <section className="header">
        <div>
          <p className="eyebrow">Telegram 内容接收平台</p>
          <h1>采集任务看板</h1>
        </div>
        <div className="sync">
          <span className="pulse" />
          <span>{lastUpdatedAt ? `刷新于 ${lastUpdatedAt}` : "等待刷新"}</span>
        </div>
      </section>

      <section className="metrics" aria-label="采集状态统计">
        <Metric label="总链接" value={summary.total} />
        <Metric label="未处理" value={summary.unprocessed} />
        <Metric label="处理中" value={summary.processing} />
        <Metric label="待发布" value={summary.pending_publish} />
      </section>

      <section className="promptPanel">
        <div className="tableHeader">
          <h2>预制提示词</h2>
          <button className="button primary" disabled={savingPrompt} onClick={savePrompt}>
            {savingPrompt ? "保存中" : "保存"}
          </button>
        </div>
        <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} />
      </section>

      {error ? <div className="error">{error}</div> : null}

      <section className="tablePanel">
        <div className="tableHeader">
          <h2>接收记录</h2>
          <span>来自 @liuling2760_bot</span>
        </div>
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th>编号</th>
                <th>链接地址</th>
                <th>平台来源</th>
                <th>采集时间</th>
                <th>流转状态</th>
                <th>产物地址</th>
                <th>图片提示词</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td className="empty" colSpan={8}>
                    暂无记录，向机器人发送包含链接的消息后会自动出现在这里。
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id}>
                    <td className="number">#{item.number}</td>
                    <td>
                      <a className="url" href={item.url} target="_blank" rel="noreferrer">
                        {item.url}
                      </a>
                      {item.errorMessage ? <p className="rowError">{item.errorMessage}</p> : null}
                    </td>
                    <td>{sourceLabel(item.source)}</td>
                    <td>{formatCollectedAt(item.collectedAt)}</td>
                    <td>
                      <span className={`status ${item.status}`}>{statusLabels[item.status]}</span>
                    </td>
                    <td title={item.artifactUrl}>{item.artifactUrl || "-"}</td>
                    <td className="imagePrompt">{item.imagePrompt || "-"}</td>
                    <td>
                      <div className="actions">
                        <label className="button">
                          上传图片
                          <input accept="image/*" type="file" onChange={(event) => uploadImage(item.id, event).catch(reportError)} />
                        </label>
                        <button className="button danger" onClick={() => deleteItem(item.id).catch(reportError)}>
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function formatCollectedAt(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(value));
}
