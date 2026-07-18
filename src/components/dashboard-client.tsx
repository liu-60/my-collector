"use client";

import {
  CheckCircleOutlined,
  ClearOutlined,
  CloudUploadOutlined,
  CopyOutlined,
  DeleteOutlined,
  EyeOutlined,
  FileTextOutlined,
  LinkOutlined,
  ReloadOutlined,
  SearchOutlined,
  ThunderboltOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import {
  App,
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Flex,
  Grid,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import type { UploadChangeParam } from "antd/es/upload";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { platformDefinitions } from "@/lib/platforms";
import type { CollectorItem, ItemStatus } from "@/lib/types";

type SystemStatus = {
  status: "ok" | "warning" | "failed";
  checkedAt: string;
  checks: Array<{
    key: string;
    label: string;
    status: "ok" | "warning" | "failed";
    message: string;
  }>;
};

type PlatformPublishPlan = {
  canonicalTitle: string;
  registryVerifiedAt: string;
  platforms: Array<{
    platform: string;
    displayName: string;
    title: string;
    titleLength: number;
    titleSpec: {
      minChars: number;
      maxChars: number;
      recommendedMaxChars: number;
      confidence: string;
    };
  }>;
};

const { Paragraph, Text, Title } = Typography;
const { useBreakpoint } = Grid;

const statusLabels: Record<ItemStatus, string> = {
  unprocessed: "未处理",
  processing: "处理中",
  completed: "已完成",
  pending_publish: "待发布",
  publishing: "发布中",
  published: "已发布",
  failed: "失败",
};

const statusColors: Record<ItemStatus, string> = {
  unprocessed: "gold",
  processing: "blue",
  completed: "green",
  pending_publish: "purple",
  publishing: "processing",
  published: "success",
  failed: "red",
};

const platformLabels: Record<string, string> = Object.fromEntries(
  platformDefinitions.map((platform) => [platform.id, platform.label]),
);

export function DashboardClient() {
  const { message, modal } = App.useApp();
  const screens = useBreakpoint();
  const isMobile = !screens.md;
  const [items, setItems] = useState<CollectorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("unpublished");
  const [lastRefreshText, setLastRefreshText] = useState("");
  const [outputItem, setOutputItem] = useState<CollectorItem | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [systemLoading, setSystemLoading] = useState(false);
  const [publishPlan, setPublishPlan] = useState<{ item: CollectorItem; plan: PlatformPublishPlan } | null>(null);

  async function loadData() {
    const response = await fetch("/api/items?limit=1000", { cache: "no-store" });
    if (!response.ok) throw new Error("接收记录加载失败");
    const body = await response.json() as { items: CollectorItem[] };
    setItems(body.items);
    setLastRefreshText(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
    setLoading(false);
  }

  async function loadSystemStatus() {
    const response = await fetch("/api/system/status", { cache: "no-store" });
    if (!response.ok) throw new Error("系统状态检查失败");
    setSystemStatus(await response.json() as SystemStatus);
  }

  useEffect(() => {
    loadData().catch((error) => message.error(error instanceof Error ? error.message : "加载失败"));
    loadSystemStatus().catch(() => undefined);
    const timer = window.setInterval(() => {
      loadData().catch(() => undefined);
      loadSystemStatus().catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, []);

  const filteredItems = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return items.filter((item) => {
      const matchedQuery =
        !normalizedQuery ||
        item.url.toLowerCase().includes(normalizedQuery) ||
        String(item.number).includes(normalizedQuery.replace(/^tg-/i, ""));
      const matchedStatus =
        statusFilter === "all" ||
        (statusFilter === "unpublished" ? item.status !== "published" : item.status === statusFilter);
      return matchedQuery && matchedStatus;
    });
  }, [items, query, statusFilter]);

  const summary = useMemo(() => {
    return items.reduce(
      (acc, item) => {
        acc.total += 1;
        acc[item.status] += 1;
        return acc;
      },
      {
        total: 0,
        unprocessed: 0,
        processing: 0,
        completed: 0,
        pending_publish: 0,
        publishing: 0,
        published: 0,
        failed: 0,
      },
    );
  }, [items]);

  async function copyText(value: string, label: string) {
    if (!value) {
      message.warning(`暂无${label}可复制`);
      return;
    }
    await navigator.clipboard.writeText(value);
    message.success(`${label}已复制`);
  }

  async function deleteItem(item: CollectorItem) {
    modal.confirm({
      title: `删除 ${formatNumber(item.number)}？`,
      content: "会同时删除该编号目录下的文档和图片。",
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        const response = await fetch(`/api/items/${item.id}`, { method: "DELETE" });
        if (!response.ok) throw new Error("删除失败");
        message.success("已删除");
        await loadData();
      },
    });
  }

  async function clearTestData() {
    const previewResponse = await fetch("/api/items/cleanup?dryRun=1", { method: "DELETE" });
    const preview = await previewResponse.json().catch(() => ({}));
    if (!previewResponse.ok) {
      message.error(preview.error || "清理范围检查失败");
      return;
    }
    modal.confirm({
      title: "清空全部测试数据？",
      content: `将删除 ${preview.itemCount || 0} 条记录、${preview.directoryCount || 0} 个编号目录，并清空任务与 LLM 日志。系统配置、提示词和平台登录态会保留。`,
      okText: "确认清空",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        const response = await fetch("/api/items/cleanup", { method: "DELETE" });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "清空失败");
        message.success(`已清理 ${body.itemCount || 0} 条记录和 ${body.directoryCount || 0} 个目录`);
        await Promise.all([loadData(), loadSystemStatus()]);
      },
    });
  }

  async function generateImage(item: CollectorItem) {
    const response = await fetch(`/api/items/${item.id}/generate-image`, { method: "POST" });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      message.error(body.error || "图片生成失败");
      return;
    }
    message.success("图片已生成");
    await loadData();
  }

  async function openPublishPlan(item: CollectorItem) {
    const response = await fetch(`/api/items/${item.id}/publish`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      message.error(body.error || "发布计划检查失败");
      return;
    }
    setPublishPlan({ item, plan: body as PlatformPublishPlan });
  }

  async function publishItem(item: CollectorItem, platformTitles: Record<string, string>) {
    const response = await fetch(`/api/items/${item.id}/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platformTitles }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      message.error(body.error || "发布失败");
      await loadData();
      return;
    }
    message.success("发布完成");
    setPublishPlan(null);
    await loadData();
  }

  async function restartSystemDependencies() {
    setSystemLoading(true);
    try {
      const response = await fetch("/api/system/restart", { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "重启失败");
      setSystemStatus(body as SystemStatus);
      message.success("已重启依赖并完成检查");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "重启失败");
      await loadSystemStatus().catch(() => undefined);
    } finally {
      setSystemLoading(false);
    }
  }

  function uploadProps(item: CollectorItem) {
    return {
      name: "image",
      action: `/api/items/${item.id}/image`,
      showUploadList: false,
      accept: "image/*",
      onChange(info: UploadChangeParam) {
        if (info.file.status === "done") {
          message.success("图片已上传");
          loadData().catch(() => undefined);
        }
        if (info.file.status === "error") {
          message.error("图片上传失败");
        }
      },
    };
  }

  const columns = useMemo<ColumnsType<CollectorItem>>(() => [
    {
      title: "编号",
      width: 104,
      render: (_, item) => <Text strong>{formatNumber(item.number)}</Text>,
      shouldCellUpdate: (record, previous) => record.number !== previous.number,
    },
    {
      title: "链接地址",
      dataIndex: "url",
      ellipsis: true,
      render: (url: string) => (
        <a className="linkText" href={url} target="_blank" rel="noreferrer">
          {url}
        </a>
      ),
    },
    {
      title: "采集时间",
      width: 170,
      render: (_, item) => formatCollectedAt(item.collectedAt),
      responsive: ["lg"],
    },
    {
      title: "流转状态",
      width: 112,
      render: (_, item) => <Tag color={statusColors[item.status]}>{statusLabels[item.status]}</Tag>,
    },
    {
      title: "图片提示词",
      width: 340,
      responsive: ["md"],
      render: (_, item) => (
        <Space orientation="vertical" size={4} className="promptCell">
          <Text>{item.imagePrompt || "未生成"}</Text>
          <Button
            size="small"
            type="link"
            icon={<CopyOutlined />}
            onClick={() => copyText(item.imagePrompt, "图片提示词")}
          >
            复制
          </Button>
        </Space>
      ),
    },
    {
      title: "操作",
      width: 300,
      fixed: "right",
      render: (_, item) => (
        <Space wrap size={4}>
          <Button size="small" icon={<EyeOutlined />} onClick={() => setOutputItem(item)}>
            输出源
          </Button>
          <Upload {...uploadProps(item)} disabled={Object.keys(item.platformArtifacts).length > 0}>
            <Button size="small" icon={<UploadOutlined />} disabled={Object.keys(item.platformArtifacts).length > 0}>
              图片
            </Button>
          </Upload>
          <Button size="small" onClick={() => generateImage(item)} disabled={!item.imagePrompt || Object.keys(item.platformArtifacts).length > 0}>
            生图
          </Button>
          <Button size="small" type="primary" onClick={() => openPublishPlan(item)} disabled={!hasPublishArtifacts(item)}>
            发布
          </Button>
          <Button size="small" danger icon={<DeleteOutlined />} onClick={() => deleteItem(item)} />
        </Space>
      ),
    },
  ], []);

  return (
    <div className="pageStack">
      <Flex justify="space-between" align="center" gap={16} className="pageHeader">
        <div>
          <Title level={1}>采集任务看板</Title>
          <Text type="secondary">接收 Telegram 链接，自动采集、改写、生图并串行发布。</Text>
        </div>
        <Space wrap>
          <Badge color="#27b36a" text={lastRefreshText ? `刷新于 ${lastRefreshText}` : "等待刷新"} />
          <Button icon={<ReloadOutlined />} onClick={() => loadData()} />
          <Button danger icon={<ClearOutlined />} onClick={clearTestData}>
            清空测试数据
          </Button>
        </Space>
      </Flex>

      <SystemStatusCard
        status={systemStatus}
        loading={systemLoading}
        onRefresh={loadSystemStatus}
        onRestart={restartSystemDependencies}
      />

      <Row gutter={[16, 16]}>
        <Col xs={12} lg={6}><StatCard title="总链接" value={summary.total} icon={<LinkOutlined />} /></Col>
        <Col xs={12} lg={6}><StatCard title="未处理" value={summary.unprocessed} icon={<FileTextOutlined />} /></Col>
        <Col xs={12} lg={6}><StatCard title="处理中" value={summary.processing + summary.publishing} icon={<ThunderboltOutlined />} /></Col>
        <Col xs={12} lg={6}><StatCard title="待发布" value={summary.pending_publish} icon={<CheckCircleOutlined />} highlight /></Col>
      </Row>

      <Card className="sectionCard">
        <Flex justify="space-between" align={isMobile ? "stretch" : "center"} gap={12} vertical={isMobile}>
          <Input
            className="searchInput"
            prefix={<SearchOutlined />}
            placeholder="搜索链接、任务编号..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Select
            value={statusFilter}
            onChange={setStatusFilter}
            className="statusSelect"
            options={[
              { value: "unpublished", label: "未发布" },
              { value: "all", label: "全部状态" },
              ...Object.entries(statusLabels).map(([value, label]) => ({ value, label })),
            ]}
          />
        </Flex>
      </Card>

      <Card className="sectionCard" title={`接收记录（${filteredItems.length}）`}>
        {isMobile ? (
          <Space orientation="vertical" size={12} className="mobileList">
            {filteredItems.slice(0, 20).map((item) => (
              <Card key={item.id} className="mobileRecord">
                <Flex justify="space-between" align="flex-start" gap={10}>
                  <div>
                    <Text strong>{formatNumber(item.number)}</Text>
                    <Paragraph className="mobileUrl">{item.url}</Paragraph>
                    <Text type="secondary">{formatCollectedAt(item.collectedAt)}</Text>
                  </div>
                  <Tag color={statusColors[item.status]}>{statusLabels[item.status]}</Tag>
                </Flex>
                <Space wrap size={6} className="mobileActions">
                  <Button size="small" onClick={() => setOutputItem(item)}>输出源</Button>
                  <Button size="small" type="primary" onClick={() => openPublishPlan(item)} disabled={!hasPublishArtifacts(item)}>发布</Button>
                </Space>
              </Card>
            ))}
          </Space>
        ) : (
          <Table
            size="small"
            rowKey="id"
            loading={loading}
            columns={columns}
            dataSource={filteredItems}
            pagination={{ pageSize: 50, showSizeChanger: true, pageSizeOptions: [20, 50, 100] }}
            scroll={{ x: 1120, y: 560 }}
            tableLayout="fixed"
            virtual
          />
        )}
      </Card>

      <OutputSourceModal
        item={outputItem}
        onClose={() => setOutputItem(null)}
        onCopy={copyText}
      />
      <PublishPlanModal
        value={publishPlan}
        onCancel={() => setPublishPlan(null)}
        onPublish={publishItem}
      />
    </div>
  );
}

function SystemStatusCard({
  status,
  loading,
  onRefresh,
  onRestart,
}: {
  status: SystemStatus | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onRestart: () => Promise<void>;
}) {
  const visibleChecks = status?.checks.filter((check) => check.status !== "ok") ?? [];
  const alertType = status?.status === "failed" ? "error" : status?.status === "warning" ? "warning" : "success";
  const description = visibleChecks.length
    ? visibleChecks.map((check) => `${check.label}: ${check.message}`).join("；")
    : "发布运行时、content-factory 和已启用平台登录态均已就绪。Edge 无需常开，发布时会自动启动。";

  return (
    <Card className="sectionCard">
      <Alert
        type={alertType}
        showIcon
        message={status ? `发布就绪检查：${status.status === "ok" ? "可以发布" : status.status === "warning" ? "可以发布，有提醒" : "需要处理"}` : "正在检查发布条件"}
        description={(
          <Space orientation="vertical" size={10} style={{ width: "100%" }}>
            <Text>{description}</Text>
            <Space wrap>
              <Button size="small" icon={<ReloadOutlined />} onClick={() => onRefresh()} disabled={loading}>
                重新检查
              </Button>
              <Button size="small" type="primary" loading={loading} onClick={() => onRestart()}>
                打开登录窗口并检查
              </Button>
            </Space>
          </Space>
        )}
      />
    </Card>
  );
}

function PublishPlanModal({
  value,
  onCancel,
  onPublish,
}: {
  value: { item: CollectorItem; plan: PlatformPublishPlan } | null;
  onCancel: () => void;
  onPublish: (item: CollectorItem, titles: Record<string, string>) => Promise<void>;
}) {
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setTitles(value
      ? Object.fromEntries(value.plan.platforms.map((entry) => [entry.platform, entry.title]))
      : {});
  }, [value]);

  const invalid = value?.plan.platforms.some((entry) => {
    const length = Array.from((titles[entry.platform] || "").trim()).length;
    return length < entry.titleSpec.minChars || length > entry.titleSpec.maxChars;
  }) ?? false;

  async function submit() {
    if (!value || invalid) return;
    setSubmitting(true);
    try {
      await onPublish(value.item, titles);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={value ? `${formatNumber(value.item.number)} 发布标题` : "发布标题"}
      open={Boolean(value)}
      onCancel={onCancel}
      onOk={submit}
      okText="确认发布"
      cancelText="取消"
      okButtonProps={{ disabled: invalid }}
      confirmLoading={submitting}
      width={680}
    >
      <Space orientation="vertical" size={16} style={{ width: "100%" }}>
        {value?.plan.platforms.map((entry) => {
          const title = titles[entry.platform] || "";
          const length = Array.from(title.trim()).length;
          const valid = length >= entry.titleSpec.minChars && length <= entry.titleSpec.maxChars;
          return (
            <div key={entry.platform}>
              <Flex justify="space-between" align="center" gap={12}>
                <Text strong>{entry.displayName}</Text>
                <Text type={valid ? "secondary" : "danger"}>
                  {length}/{entry.titleSpec.maxChars}
                </Text>
              </Flex>
              <Input
                value={title}
                status={valid ? undefined : "error"}
                onChange={(event) => setTitles((current) => ({
                  ...current,
                  [entry.platform]: event.target.value,
                }))}
              />
            </div>
          );
        })}
      </Space>
    </Modal>
  );
}

function OutputSourceModal({
  item,
  onClose,
  onCopy,
}: {
  item: CollectorItem | null;
  onClose: () => void;
  onCopy: (value: string, label: string) => Promise<void>;
}) {
  const platformArtifacts = item
    ? platformDefinitions.flatMap((platform) => {
      const artifact = item.platformArtifacts[platform.id];
      return artifact ? [{ platform, artifact }] : [];
    })
    : [];

  return (
    <Modal title={item ? `${formatNumber(item.number)} 输出源` : "输出源"} open={Boolean(item)} onCancel={onClose} footer={null} width={820}>
      {item ? (
        <Space orientation="vertical" size={16} className="fullWidth">
          <Descriptions bordered size="small" column={1}>
            <Descriptions.Item label="产物根目录">
              <PathValue value={item.artifactUrl} label="产物根目录" onCopy={onCopy} />
            </Descriptions.Item>
            <Descriptions.Item label="原产物目录">
              <PathValue value={item.oldDir} label="原产物目录" onCopy={onCopy} />
            </Descriptions.Item>
            {platformArtifacts.length === 0 ? (
              <>
                <Descriptions.Item label="历史新产物目录">
                  <PathValue value={item.newDir} label="历史新产物目录" onCopy={onCopy} />
                </Descriptions.Item>
                <Descriptions.Item label="历史新文章">
                  <PathValue value={item.newMarkdownPath} label="历史新文章路径" onCopy={onCopy} />
                </Descriptions.Item>
                <Descriptions.Item label="历史封面图片">
                  <PathValue value={item.generatedImagePath} label="历史封面图片路径" onCopy={onCopy} />
                </Descriptions.Item>
              </>
            ) : null}
          </Descriptions>

          <Card size="small" title="平台产物">
            {platformArtifacts.length ? (
              <Space orientation="vertical" size={12} className="fullWidth">
                {platformArtifacts.map(({ platform, artifact }) => (
                  <Descriptions key={platform.id} bordered size="small" column={1} title={platform.label}>
                    <Descriptions.Item label="平台">{platform.label}</Descriptions.Item>
                    <Descriptions.Item label="目录">
                      <PathValue value={artifact.dir} label={`${platform.label}目录`} onCopy={onCopy} />
                    </Descriptions.Item>
                    <Descriptions.Item label="Markdown">
                      <PathValue value={artifact.markdownPath} label={`${platform.label} Markdown`} onCopy={onCopy} />
                    </Descriptions.Item>
                    <Descriptions.Item label="封面">
                      <PathValue value={artifact.coverImagePath} label={`${platform.label}封面`} onCopy={onCopy} />
                    </Descriptions.Item>
                    <Descriptions.Item label="生成状态"><Tag>{artifact.generationStatus}</Tag></Descriptions.Item>
                    {artifact.qualityScore !== undefined ? (
                      <Descriptions.Item label="内容质量">
                        <Space wrap>
                          <Tag color={artifact.qualityScore >= 80 ? "green" : "orange"}>质量 {artifact.qualityScore}/100</Tag>
                          {artifact.qualityRevisionCount ? <Tag color="blue">已重写一次</Tag> : null}
                          {artifact.qualityIssues?.length ? (
                            <Tooltip title={artifact.qualityIssues.map((issue) => issue.message).join("；")}>
                              <Tag color="warning">存在检查项</Tag>
                            </Tooltip>
                          ) : null}
                        </Space>
                      </Descriptions.Item>
                    ) : null}
                    <Descriptions.Item label="发布状态"><Tag>{artifact.publishStatus}</Tag></Descriptions.Item>
                    <Descriptions.Item label="错误">
                      <Text type={artifact.errorMessage ? "danger" : "secondary"}>{artifact.errorMessage || "暂无"}</Text>
                    </Descriptions.Item>
                  </Descriptions>
                ))}
              </Space>
            ) : (
              <Text type="secondary">历史记录尚无平台独立产物。</Text>
            )}
          </Card>

          <Card size="small" title="发布输出">
            {item.publishResults?.length ? (
              <Space orientation="vertical" className="fullWidth">
                {item.publishResults.map((result) => (
                  <Flex key={`${result.platform}-${result.postUrl}`} justify="space-between" gap={12} align="center" className="outputRow">
                    <Text strong>{platformLabels[result.platform] || result.platform}</Text>
                    <a href={result.postUrl} target="_blank" rel="noreferrer" className="outputLink">
                      {result.postUrl}
                    </a>
                    <Button size="small" icon={<CopyOutlined />} onClick={() => onCopy(result.postUrl, `${platformLabels[result.platform] || result.platform}地址`)}>
                      复制
                    </Button>
                  </Flex>
                ))}
              </Space>
            ) : (
              <Text type="secondary">暂无发布输出。</Text>
            )}
          </Card>
        </Space>
      ) : null}
    </Modal>
  );
}

function PathValue({ value, label, onCopy }: { value: string; label: string; onCopy: (value: string, label: string) => Promise<void> }) {
  return (
    <Flex gap={8} align="center">
      <Text className="pathText">{value || "暂无"}</Text>
      <Button size="small" icon={<CopyOutlined />} onClick={() => onCopy(value, label)}>
        复制
      </Button>
    </Flex>
  );
}

function hasPublishArtifacts(item: CollectorItem) {
  return Boolean(item.newDir || Object.keys(item.platformArtifacts).length);
}

function StatCard({ title, value, icon, highlight = false }: { title: string; value: number; icon: ReactNode; highlight?: boolean }) {
  return (
    <Card className="statCard">
      <Flex justify="space-between" align="flex-start">
        <Statistic title={title} value={value} styles={highlight ? { content: { color: "#5b3fd6" } } : undefined} />
        <span className="statIcon">{icon}</span>
      </Flex>
    </Card>
  );
}

function formatNumber(number: number) {
  return `TG-${String(number).padStart(3, "0")}`;
}

function formatCollectedAt(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}
