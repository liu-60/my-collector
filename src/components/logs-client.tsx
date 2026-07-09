"use client";

import { DeleteOutlined, ReloadOutlined } from "@ant-design/icons";
import { App, Button, Card, Descriptions, Flex, Space, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { LlmLogEntry } from "@/lib/llm-logs";
import type { TaskLogEntry } from "@/lib/task-logs";

const { Paragraph, Text, Title } = Typography;

const llmStatusColor: Record<LlmLogEntry["status"], string> = {
  success: "success",
  failed: "red",
};

const taskStatusColor: Record<TaskLogEntry["status"], string> = {
  started: "processing",
  success: "success",
  failed: "red",
  info: "blue",
};

export function LogsClient() {
  const { message } = App.useApp();
  const [llmLogs, setLlmLogs] = useState<LlmLogEntry[]>([]);
  const [taskLogs, setTaskLogs] = useState<TaskLogEntry[]>([]);
  const [loadingLlm, setLoadingLlm] = useState(true);
  const [loadingTasks, setLoadingTasks] = useState(true);

  const loadLlmLogs = useCallback(async () => {
    setLoadingLlm(true);
    const response = await fetch("/api/llm-logs?limit=200", { cache: "no-store" });
    if (!response.ok) {
      throw new Error("LLM logs failed to load");
    }
    const body = (await response.json()) as { logs: LlmLogEntry[] };
    setLlmLogs(body.logs);
    setLoadingLlm(false);
  }, []);

  const loadTaskLogs = useCallback(async () => {
    setLoadingTasks(true);
    const response = await fetch("/api/task-logs?limit=200", { cache: "no-store" });
    if (!response.ok) {
      throw new Error("Task logs failed to load");
    }
    const body = (await response.json()) as { logs: TaskLogEntry[] };
    setTaskLogs(body.logs);
    setLoadingTasks(false);
  }, []);

  const loadAllLogs = useCallback(async () => {
    await Promise.all([loadLlmLogs(), loadTaskLogs()]);
  }, [loadLlmLogs, loadTaskLogs]);

  useEffect(() => {
    loadAllLogs().catch((error) => {
      setLoadingLlm(false);
      setLoadingTasks(false);
      message.error(error instanceof Error ? error.message : "Logs failed to load");
    });
  }, [loadAllLogs, message]);

  async function clearLlmLogs() {
    setLoadingLlm(true);
    try {
      const response = await fetch("/api/llm-logs", { method: "DELETE" });
      const body = (await response.json().catch(() => ({}))) as { count?: number; error?: string };
      if (!response.ok) {
        throw new Error(body.error || "LLM logs failed to clear");
      }
      setLlmLogs([]);
      message.success(`Cleared ${body.count || 0} LLM logs`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "LLM logs failed to clear");
    } finally {
      setLoadingLlm(false);
    }
  }

  async function clearTaskLogs() {
    setLoadingTasks(true);
    try {
      const response = await fetch("/api/task-logs", { method: "DELETE" });
      const body = (await response.json().catch(() => ({}))) as { count?: number; error?: string };
      if (!response.ok) {
        throw new Error(body.error || "Task logs failed to clear");
      }
      setTaskLogs([]);
      message.success(`Cleared ${body.count || 0} task logs`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "Task logs failed to clear");
    } finally {
      setLoadingTasks(false);
    }
  }

  const llmColumns = useMemo<ColumnsType<LlmLogEntry>>(() => [
    {
      title: "Time",
      dataIndex: "startedAt",
      width: 180,
      render: (value: string) => formatTime(value),
    },
    {
      title: "Purpose",
      dataIndex: "purpose",
      width: 180,
      ellipsis: true,
    },
    {
      title: "Status",
      dataIndex: "status",
      width: 92,
      render: (value: LlmLogEntry["status"]) => <Tag color={llmStatusColor[value]}>{value}</Tag>,
    },
    {
      title: "Model",
      dataIndex: "model",
      width: 170,
      ellipsis: true,
    },
    {
      title: "Duration",
      dataIndex: "durationMs",
      width: 110,
      render: (value: number) => `${value} ms`,
    },
    {
      title: "Messages",
      width: 110,
      render: (_, record) => `${record.messages.length}`,
    },
  ], []);

  const taskColumns = useMemo<ColumnsType<TaskLogEntry>>(() => [
    {
      title: "Time",
      dataIndex: "createdAt",
      width: 180,
      render: (value: string) => formatTime(value),
    },
    {
      title: "Item",
      dataIndex: "itemNumber",
      width: 88,
      render: (value?: number) => value ? `#${value}` : "-",
    },
    {
      title: "Step",
      dataIndex: "step",
      width: 160,
      ellipsis: true,
    },
    {
      title: "Status",
      dataIndex: "status",
      width: 100,
      render: (value: TaskLogEntry["status"]) => <Tag color={taskStatusColor[value]}>{value}</Tag>,
    },
    {
      title: "Message",
      dataIndex: "message",
      ellipsis: true,
    },
  ], []);

  return (
    <div className="pageStack">
      <Flex justify="space-between" align="center" gap={16} className="pageHeader">
        <div>
          <Title level={1}>Logs</Title>
          <Text type="secondary">LLM calls and automation step logs for debugging the full publish chain.</Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => loadAllLogs()} loading={loadingLlm || loadingTasks}>
          Refresh
        </Button>
      </Flex>

      <Card
        className="sectionCard"
        title="Task step logs"
        extra={<Button danger icon={<DeleteOutlined />} onClick={clearTaskLogs} disabled={!taskLogs.length}>Clear</Button>}
      >
        <Table
          rowKey="id"
          loading={loadingTasks}
          columns={taskColumns}
          dataSource={taskLogs}
          pagination={{ pageSize: 20, showSizeChanger: true }}
          tableLayout="fixed"
          scroll={{ x: 900 }}
          expandable={{ expandedRowRender: renderTaskLogDetail }}
        />
      </Card>

      <Card
        className="sectionCard"
        title="LLM logs"
        extra={<Button danger icon={<DeleteOutlined />} onClick={clearLlmLogs} disabled={!llmLogs.length}>Clear</Button>}
      >
        <Table
          rowKey="id"
          loading={loadingLlm}
          columns={llmColumns}
          dataSource={llmLogs}
          pagination={{ pageSize: 20, showSizeChanger: true }}
          tableLayout="fixed"
          scroll={{ x: 920 }}
          expandable={{ expandedRowRender: renderLlmLogDetail }}
        />
      </Card>
    </div>
  );
}

function renderTaskLogDetail(record: TaskLogEntry) {
  return (
    <Descriptions size="small" bordered column={{ xs: 1, md: 2 }}>
      <Descriptions.Item label="Created">{formatTime(record.createdAt)}</Descriptions.Item>
      <Descriptions.Item label="Item">{record.itemNumber ? `#${record.itemNumber}` : "-"}</Descriptions.Item>
      <Descriptions.Item label="Step">{record.step}</Descriptions.Item>
      <Descriptions.Item label="Status">{record.status}</Descriptions.Item>
      <Descriptions.Item label="Message" span={2}>{record.message}</Descriptions.Item>
      {record.details ? <Descriptions.Item label="Details" span={2}>{record.details}</Descriptions.Item> : null}
    </Descriptions>
  );
}

function renderLlmLogDetail(record: LlmLogEntry) {
  return (
    <Space orientation="vertical" size={12} className="fullWidth logDetail">
      <Descriptions size="small" bordered column={{ xs: 1, md: 2 }}>
        <Descriptions.Item label="Started">{formatTime(record.startedAt)}</Descriptions.Item>
        <Descriptions.Item label="Finished">{formatTime(record.finishedAt)}</Descriptions.Item>
        <Descriptions.Item label="Temperature">{record.temperature}</Descriptions.Item>
        <Descriptions.Item label="Duration">{record.durationMs} ms</Descriptions.Item>
      </Descriptions>

      {record.messages.map((entry, index) => (
        <Card key={`${entry.role}-${index}`} size="small" title={`${index + 1}. ${entry.role}`}>
          <pre className="logPre">{entry.content}</pre>
        </Card>
      ))}

      {record.responsePreview ? (
        <Card size="small" title="Response preview">
          <pre className="logPre">{record.responsePreview}</pre>
        </Card>
      ) : null}

      {record.errorMessage ? (
        <Card size="small" title="Error">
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
