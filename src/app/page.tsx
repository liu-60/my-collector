"use client";

import { useEffect, useMemo, useState } from "react";
import { sourceLabel } from "@/lib/source";
import type { CollectorItem, ItemStatus } from "@/lib/types";

const statusLabels: Record<ItemStatus, string> = {
  unprocessed: "未处理",
  processing: "处理中",
  completed: "已完成",
};

export default function Home() {
  const [items, setItems] = useState<CollectorItem[]>([]);
  const [error, setError] = useState("");
  const [lastUpdatedAt, setLastUpdatedAt] = useState("");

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

  useEffect(() => {
    loadItems().catch((loadError: unknown) => {
      setError(loadError instanceof Error ? loadError.message : "加载失败");
    });

    const timer = window.setInterval(() => {
      loadItems().catch((loadError: unknown) => {
        setError(loadError instanceof Error ? loadError.message : "加载失败");
      });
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
      { total: 0, unprocessed: 0, processing: 0, completed: 0 },
    );
  }, [items]);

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
        <Metric label="已完成" value={summary.completed} />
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
                <th>链接地址</th>
                <th>平台来源</th>
                <th>采集时间</th>
                <th>流转状态</th>
                <th>产物地址</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td className="empty" colSpan={5}>
                    暂无记录，向机器人发送包含链接的消息后会自动出现在这里。
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <a className="url" href={item.url} target="_blank" rel="noreferrer">
                        {item.url}
                      </a>
                    </td>
                    <td>{sourceLabel(item.source)}</td>
                    <td>{formatCollectedAt(item.collectedAt)}</td>
                    <td>
                      <span className={`status ${item.status}`}>{statusLabels[item.status]}</span>
                    </td>
                    <td>{item.artifactUrl || "-"}</td>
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
