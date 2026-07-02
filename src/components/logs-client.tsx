"use client";

import { DeleteOutlined, ReloadOutlined } from "@ant-design/icons";
import { App, Button, Card, Descriptions, Flex, Space, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { LlmLogEntry } from "@/lib/llm-logs";

const { Paragraph, Text, Title } = Typography;

const statusColor: Record<LlmLogEntry["status"], string> = {
  success: "success",
  failed: "red",
};

const statusLabel: Record<LlmLogEntry["status"], string> = {
  success: "成功",
  failed: "失败",
};

const roleLabel: Record<string, string> = {
  system: "系统提示词",
  user: "用户内容",
};

export function LogsClient() {
  const { message } = App.useApp();
  const [logs, setLogs] = useState<LlmLogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    const response = await fetch("/api/llm-logs?limit=200", { cache: "no-store" });
    if (!response.ok) {
      throw new Error("LLM 日志加载失败");
    }
    const body = (await response.json()) as { logs: LlmLogEntry[] };
    setLogs(body.logs);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadLogs().catch((error) => {
      setLoading(false);
      message.error(error instanceof Error ? error.message : "LLM 日志加载失败");
    });
  }, [loadLogs, message]);

  async function clearLogs() {
    setLoading(true);
    try {
      const response = await fetch("/api/llm-logs", { method: "DELETE" });
      const body = (await response.json().catch(() => ({}))) as { count?: number; error?: string };
      if (!response.ok) {
        throw new Error(body.error || "LLM 日志清空失败");
      }
      setLogs([]);
      message.success(`已清空 ${body.count || 0} 条 LLM 日志`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "LLM 日志清空失败");
    } finally {
      setLoading(false);
    }
  }

  const columns = useMemo<ColumnsType<LlmLogEntry>>(() => [
    {
      title: "时间",
      dataIndex: "startedAt",
      width: 180,
      render: (value: string) => formatTime(value),
    },
    {
      title: "用途",
      dataIndex: "purpose",
      width: 180,
      ellipsis: true,
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 92,
      render: (value: LlmLogEntry["status"]) => <Tag color={statusColor[value]}>{statusLabel[value]}</Tag>,
    },
    {
      title: "模型",
      dataIndex: "model",
      width: 170,
      ellipsis: true,
    },
    {
      title: "耗时",
      dataIndex: "durationMs",
      width: 110,
      render: (value: number) => `${value} ms`,
    },
    {
      title: "请求消息",
      width: 110,
      render: (_, record) => `${record.messages.length} 条`,
    },
  ], []);

  return (
    <div className="pageStack">
      <Flex justify="space-between" align="center" gap={16} className="pageHeader">
        <div>
          <Title level={1}>LLM 调用日志</Title>
          <Text type="secondary">查看文章生成与格式修复时发送给模型的提示词、输入内容、返回摘要和错误。</Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => loadLogs()} loading={loading}>
            刷新
          </Button>
          <Button danger icon={<DeleteOutlined />} onClick={clearLogs} disabled={!logs.length}>
            清空日志
          </Button>
        </Space>
      </Flex>

      <Card className="sectionCard">
        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={logs}
          pagination={{ pageSize: 20, showSizeChanger: true }}
          tableLayout="fixed"
          scroll={{ x: 920 }}
          expandable={{ expandedRowRender: renderLogDetail }}
        />
      </Card>
    </div>
  );
}

function renderLogDetail(record: LlmLogEntry) {
  return (
    <Space orientation="vertical" size={12} className="fullWidth logDetail">
      <Descriptions size="small" bordered column={{ xs: 1, md: 2 }}>
        <Descriptions.Item label="请求时间">{formatTime(record.startedAt)}</Descriptions.Item>
        <Descriptions.Item label="完成时间">{formatTime(record.finishedAt)}</Descriptions.Item>
        <Descriptions.Item label="温度">{record.temperature}</Descriptions.Item>
        <Descriptions.Item label="耗时">{record.durationMs} ms</Descriptions.Item>
      </Descriptions>

      {record.messages.map((entry, index) => (
        <Card key={`${entry.role}-${index}`} size="small" title={`${index + 1}. ${roleLabel[entry.role] || entry.role}`}>
          <pre className="logPre">{entry.content}</pre>
        </Card>
      ))}

      {record.responsePreview ? (
        <Card size="small" title="返回摘要">
          <pre className="logPre">{record.responsePreview}</pre>
        </Card>
      ) : null}

      {record.errorMessage ? (
        <Card size="small" title="错误信息">
          <Paragraph type="danger" className="compactParagraph">
            {record.errorMessage}
          </Paragraph>
        </Card>
      ) : null}
    </Space>
  );
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(value));
}
