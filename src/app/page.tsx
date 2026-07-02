"use client";

import {
  App,
  Badge,
  Button,
  Card,
  Col,
  ConfigProvider,
  Drawer,
  Flex,
  Form,
  Grid,
  Input,
  Layout,
  Menu,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  Upload,
  theme,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import type { UploadChangeParam } from "antd/es/upload";
import {
  AppstoreOutlined,
  CheckCircleOutlined,
  CloudUploadOutlined,
  CopyOutlined,
  DeleteOutlined,
  FileTextOutlined,
  LinkOutlined,
  MenuOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RobotOutlined,
  SearchOutlined,
  SettingOutlined,
  ThunderboltOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { useEffect, useMemo, useState } from "react";
import { sourceLabel } from "@/lib/source";
import type { PublicAppConfig } from "@/lib/app-config";
import type { AutomationTaskStatus } from "@/lib/task-status";
import type { CollectorItem, ItemStatus } from "@/lib/types";

const { Content, Sider } = Layout;
const { Text, Title, Paragraph } = Typography;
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

const publishPlatformOptions = [
  { value: "wechat", label: "微信公众号" },
  { value: "toutiao", label: "头条号" },
  { value: "baijiahao", label: "百家号" },
];

const publishPlatformLabels = Object.fromEntries(
  publishPlatformOptions.map((platform) => [platform.value, platform.label]),
) as Record<string, string>;

type ConfigFormValue = Partial<PublicAppConfig> & {
  llmApiKey?: string;
  imageApiKey?: string;
};

export default function Home() {
  return (
    <ConfigProvider
      theme={{
        algorithm: theme.defaultAlgorithm,
        token: {
          colorPrimary: "#1677ff",
          borderRadius: 10,
          colorBgLayout: "#f5f7fb",
          fontFamily: "Arial, 'Microsoft YaHei', sans-serif",
        },
      }}
    >
      <App>
        <Dashboard />
      </App>
    </ConfigProvider>
  );
}

function Dashboard() {
  const { message } = App.useApp();
  const screens = useBreakpoint();
  const isMobile = !screens.md;
  const [items, setItems] = useState<CollectorItem[]>([]);
  const [task, setTask] = useState<AutomationTaskStatus | null>(null);
  const [prompt, setPrompt] = useState("");
  const [config, setConfig] = useState<PublicAppConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeMenu, setActiveMenu] = useState("dashboard");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("unpublished");
  const [configOpen, setConfigOpen] = useState(false);
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [lastRefreshText, setLastRefreshText] = useState("");

  async function loadData() {
    const [itemsResponse, taskResponse, promptResponse, configResponse] = await Promise.all([
      fetch("/api/items", { cache: "no-store" }),
      fetch("/api/task-status", { cache: "no-store" }),
      fetch("/api/prompt", { cache: "no-store" }),
      fetch("/api/config", { cache: "no-store" }),
    ]);

    if (!itemsResponse.ok || !taskResponse.ok || !promptResponse.ok || !configResponse.ok) {
      throw new Error("数据加载失败");
    }

    const [itemsData, taskData, promptData, configData] = await Promise.all([
      itemsResponse.json() as Promise<{ items: CollectorItem[] }>,
      taskResponse.json() as Promise<{ task: AutomationTaskStatus }>,
      promptResponse.json() as Promise<{ prompt: string }>,
      configResponse.json() as Promise<{ config: PublicAppConfig }>,
    ]);

    setItems(itemsData.items);
    setTask(taskData.task);
    setPrompt(promptData.prompt);
    setConfig(configData.config);
    setLastRefreshText(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
    setLoading(false);
  }

  useEffect(() => {
    loadData().catch((error) => message.error(error instanceof Error ? error.message : "加载失败"));
    const timer = window.setInterval(() => {
      loadData().catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, []);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      const matchedQuery =
        !query ||
        item.url.toLowerCase().includes(query.toLowerCase()) ||
        String(item.number).includes(query.replace(/^TG-/i, ""));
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

  async function savePrompt() {
    setSavingPrompt(true);
    try {
      const response = await fetch("/api/prompt", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      if (!response.ok) throw new Error("提示词保存失败");
      message.success("提示词已保存");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "提示词保存失败");
    } finally {
      setSavingPrompt(false);
    }
  }

  async function copyText(value: string, label: string) {
    if (!value) {
      message.warning(`暂无${label}可复制`);
      return;
    }
    await navigator.clipboard.writeText(value);
    message.success(`${label}已复制`);
  }

  async function deleteItem(id: string) {
    const response = await fetch(`/api/items/${id}`, { method: "DELETE" });
    if (!response.ok) {
      message.error("删除失败");
      return;
    }
    message.success("已删除");
    await loadData();
  }

  async function generateImage(item: CollectorItem) {
    const response = await fetch(`/api/items/${item.id}/generate-image`, { method: "POST" });
    if (!response.ok) {
      message.error("图片生成失败");
      return;
    }
    message.success("图片已生成");
    await loadData();
  }

  async function publishItem(item: CollectorItem, dryRun = false) {
    const response = await fetch(`/api/items/${item.id}/publish${dryRun ? "?dryRun=1" : ""}`, { method: "POST" });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      message.error(body.error || "发布失败");
      await loadData();
      return;
    }
    const body = await response.json().catch(() => ({}));
    const count = Array.isArray(body.results) ? body.results.length : 1;
    message.success(dryRun ? `发布链路自测成功：${count} 个平台` : `发布成功：${count} 个平台`);
    await loadData();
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

  const columns: ColumnsType<CollectorItem> = [
    {
      title: "优先级",
      width: 80,
      render: (_, item) => <PriorityTag number={item.number} />,
    },
    {
      title: "编号",
      width: 100,
      render: (_, item) => <Text strong>{formatNumber(item.number)}</Text>,
    },
    {
      title: "链接地址",
      dataIndex: "url",
      render: (url: string) => (
        <a className="linkText" href={url} target="_blank" rel="noreferrer">
          {url}
        </a>
      ),
    },
    {
      title: "平台来源",
      width: 120,
      render: (_, item) => sourceLabel(item.source),
      responsive: ["md"],
    },
    {
      title: "采集时间",
      width: 170,
      render: (_, item) => formatCollectedAt(item.collectedAt),
      responsive: ["lg"],
    },
    {
      title: "流转状态",
      width: 120,
      render: (_, item) => <Tag color={statusColors[item.status]}>{statusLabels[item.status]}</Tag>,
    },
    {
      title: "图片提示词",
      width: 320,
      render: (_, item) => (
        <Space orientation="vertical" size={4} className="promptCell">
          <Text>{item.imagePrompt || "未配置"}</Text>
          <Button size="small" type="link" icon={<CopyOutlined />} onClick={() => copyText(item.imagePrompt, "图片提示词")}>
            复制
          </Button>
        </Space>
      ),
      responsive: ["md"],
    },
    {
      title: "操作",
      width: 250,
      fixed: "right",
      render: (_, item) => (
        <Space wrap size={4}>
          <Button size="small" type="link" onClick={() => copyText(item.newDir || item.artifactUrl, "图片产物地址")}>
            复制产物地址
          </Button>
          {item.publishResults?.length ? (
            item.publishResults.map((result) => (
              <Button key={`${item.id}-${result.platform}`} size="small" type="link" href={result.postUrl} target="_blank">
                {publishPlatformLabels[result.platform] || result.platform}
              </Button>
            ))
          ) : item.publishUrl ? (
            <Button size="small" type="link" href={item.publishUrl} target="_blank">
              查看
            </Button>
          ) : null}
          <Upload {...uploadProps(item)}>
            <Button size="small" icon={<UploadOutlined />}>
              图片
            </Button>
          </Upload>
          <Button size="small" onClick={() => generateImage(item)} disabled={!item.imagePrompt}>
            生图
          </Button>
          <Button size="small" type="primary" onClick={() => publishItem(item)} disabled={!item.newDir}>
            发布
          </Button>
          <Button size="small" danger icon={<DeleteOutlined />} onClick={() => deleteItem(item.id)} />
        </Space>
      ),
    },
  ];

  const menu = (
    <Menu
      mode="inline"
      selectedKeys={[activeMenu]}
      onClick={({ key }) => {
        setActiveMenu(String(key));
        setDrawerOpen(false);
        if (key === "settings") setConfigOpen(true);
      }}
      items={[
        { key: "dashboard", icon: <AppstoreOutlined />, label: "采集看板" },
        { key: "list", icon: <FileTextOutlined />, label: "任务列表" },
        { key: "publish", icon: <CloudUploadOutlined />, label: "发布管理" },
        { key: "prompt", icon: <RobotOutlined />, label: "提示词库" },
        { key: "settings", icon: <SettingOutlined />, label: "系统设置" },
      ]}
    />
  );

  return (
    <Layout className="appShell">
      {!isMobile ? (
        <Sider width={244} theme="light" className="sideNav">
          <Brand />
          {menu}
          <div className="sideFoot">v2.5.0<br />来自 @liuling2760_bot</div>
        </Sider>
      ) : null}
      <Layout>
        <Content className="mainContent">
          <Flex justify="space-between" align="center" gap={16} className="topBar">
            <Space>
              {isMobile ? <Button icon={<MenuOutlined />} onClick={() => setDrawerOpen(true)} /> : null}
              {!isMobile ? (
                <Input
                  className="searchInput"
                  prefix={<SearchOutlined />}
                  placeholder="搜索链接、任务编号..."
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              ) : (
                <Title level={4} className="mobileTitle">采集任务看板</Title>
              )}
            </Space>
            <Space>
              <Badge color="#27b36a" text={lastRefreshText ? `刷新于 ${lastRefreshText}` : "等待刷新"} />
              <Button type="primary" icon={<PlusOutlined />}>新建任务</Button>
            </Space>
          </Flex>

          {!isMobile ? <Title level={1}>采集任务看板</Title> : null}

          <Row gutter={[16, 16]} className="statsRow">
            <Col xs={12} lg={6}><StatCard title="总链接" value={summary.total} icon={<LinkOutlined />} /></Col>
            <Col xs={12} lg={6}><StatCard title="未处理" value={summary.unprocessed} icon={<RobotOutlined />} /></Col>
            <Col xs={12} lg={6}><StatCard title="处理中" value={summary.processing} icon={<ThunderboltOutlined />} /></Col>
            <Col xs={12} lg={6}><StatCard title="待发布" value={summary.pending_publish} icon={<CheckCircleOutlined />} highlight /></Col>
          </Row>

          <Card className="sectionCard">
            <Flex justify="space-between" align="center" gap={16}>
              <div>
                <Title level={3}>当前任务</Title>
                {task?.active ? (
                  <Paragraph>
                    正在处理 <Text strong>#{task.number}</Text>：
                    <Text copyable={{ text: task.url }}>{task.url}</Text>
                  </Paragraph>
                ) : (
                  <Paragraph type="secondary">当前没有正在处理的任务。建议开始处理 {summary.pending_publish} 个待发布任务。</Paragraph>
                )}
                <Space>
                  <Button type="primary" icon={<PlayCircleOutlined />} onClick={() => publishItem(items.find((item) => item.status === "pending_publish") || items[0], true)} disabled={!items.length}>
                    发布链路自测
                  </Button>
                  <Button onClick={() => setActiveMenu("list")}>查看队列</Button>
                </Space>
              </div>
              <Badge status={task?.active ? "processing" : "success"} text={task?.active ? "运行中" : "空闲"} />
            </Flex>
          </Card>

          <Card className="sectionCard" id="prompt">
            <Flex justify="space-between" align="center">
              <Title level={3}>预制提示词</Title>
              <Button type="primary" loading={savingPrompt} onClick={savePrompt}>保存</Button>
            </Flex>
            <Tabs
              items={[
                {
                  key: "wechat",
                  label: "公众号文章",
                  children: <Input.TextArea value={prompt} onChange={(event) => setPrompt(event.target.value)} autoSize={{ minRows: 6, maxRows: 10 }} />,
                },
                { key: "review", label: "科技评论", children: <Text type="secondary">使用上方提示词配置主流程。</Text> },
                { key: "brief", label: "产品简报", children: <Text type="secondary">后续可扩展更多提示词模板。</Text> },
                { key: "analysis", label: "深度分析", children: <Text type="secondary">后续可扩展更多提示词模板。</Text> },
              ]}
            />
          </Card>

          <Card className="sectionCard" title={isMobile ? "待发布任务" : "接收记录"} extra={!isMobile ? (
            <Space>
              <Select
                value={statusFilter}
                onChange={setStatusFilter}
                style={{ width: 132 }}
                options={[
                  { value: "unpublished", label: "未发布" },
                  { value: "all", label: "全部状态" },
                  ...Object.entries(statusLabels).map(([value, label]) => ({ value, label })),
                ]}
              />
              <Button onClick={() => setConfigOpen(true)}>配置</Button>
            </Space>
          ) : (
            <Select
              size="small"
              value={statusFilter}
              onChange={setStatusFilter}
              style={{ width: 104 }}
              options={[
                { value: "unpublished", label: "未发布" },
                { value: "all", label: "全部" },
                ...Object.entries(statusLabels).map(([value, label]) => ({ value, label })),
              ]}
            />
          )}
          >
            {isMobile ? (
              <Space orientation="vertical" size={12} className="mobileList">
                {filteredItems.slice(0, 5).map((item) => (
                  <Card key={item.id} className="mobileRecord">
                    <Flex justify="space-between" align="flex-start">
                      <div>
                        <Text strong>{formatNumber(item.number)}</Text>
                        <Paragraph className="mobileUrl">{item.url}</Paragraph>
                        <Text type="secondary">{formatCollectedAt(item.collectedAt)}</Text>
                      </div>
                      <Space>
                        <PriorityTag number={item.number} />
                        <Tag color={statusColors[item.status]}>{statusLabels[item.status]}</Tag>
                      </Space>
                    </Flex>
                  </Card>
                ))}
              </Space>
            ) : (
              <Table
                rowKey="id"
                loading={loading}
                columns={columns}
                dataSource={filteredItems}
                pagination={{ pageSize: 10 }}
                scroll={{ x: 1280 }}
              />
            )}
          </Card>
        </Content>
      </Layout>

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} placement="left" size={260}>
        <Brand />
        {menu}
      </Drawer>

      <ConfigModal open={configOpen} config={config} onClose={() => setConfigOpen(false)} onSaved={loadData} />
    </Layout>
  );
}

function ConfigModal({ open, config, onClose, onSaved }: { open: boolean; config: PublicAppConfig | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { message } = App.useApp();
  const [form] = Form.useForm<ConfigFormValue>();
  useEffect(() => {
    if (open && config) form.setFieldsValue(config);
  }, [config, form, open]);

  async function save(values: ConfigFormValue) {
    const response = await fetch("/api/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });
    if (!response.ok) {
      message.error("配置保存失败");
      return;
    }
    message.success("配置已保存");
    await onSaved();
    onClose();
  }

  return (
    <Modal title="系统设置" open={open} onCancel={onClose} onOk={() => form.submit()} width={720}>
      <Form form={form} layout="vertical" onFinish={save}>
        <Row gutter={16}>
          <Col span={12}><Form.Item name="llmApiBaseUrl" label="LLM 地址" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="llmModel" label="LLM 模型" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={24}><Form.Item name="llmApiKey" label={`LLM Key${config?.llmApiKeyConfigured ? "（已配置）" : ""}`}><Input.Password placeholder="留空则保持不变" /></Form.Item></Col>
          <Col span={12}><Form.Item name="imageApiBaseUrl" label="图片模型地址" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={12}><Form.Item name="imageModel" label="图片模型" rules={[{ required: true }]}><Input /></Form.Item></Col>
          <Col span={24}><Form.Item name="imageApiKey" label={`图片模型 Key${config?.imageApiKeyConfigured ? "（已配置）" : ""}`}><Input.Password placeholder="留空则保持不变" /></Form.Item></Col>
          <Col span={12}><Form.Item name="imageGenerationEnabled" label="开启图片生成" valuePropName="checked"><Switch /></Form.Item></Col>
          <Col span={12}><Form.Item name="autoPublishEnabled" label="产物就绪后自动发布" valuePropName="checked"><Switch /></Form.Item></Col>
          <Col span={12}>
            <Form.Item name="publishPlatforms" label="启用发布平台" rules={[{ required: true }]}>
              <Select mode="multiple" options={publishPlatformOptions} />
            </Form.Item>
          </Col>
          <Col span={24}><Form.Item name="contentFactoryDir" label="content-factory 路径"><Input /></Form.Item></Col>
        </Row>
      </Form>
    </Modal>
  );
}

function Brand() {
  return (
    <div className="brand">
      <span>Telegram 内容接收平台</span>
      <CheckCircleOutlined />
    </div>
  );
}

function StatCard({ title, value, icon, highlight = false }: { title: string; value: number; icon: React.ReactNode; highlight?: boolean }) {
  return (
    <Card className="statCard">
      <Flex justify="space-between" align="flex-start">
        <Statistic title={title} value={value} styles={{ content: highlight ? { color: "#5b3fd6" } : undefined }} />
        <span className="statIcon">{icon}</span>
      </Flex>
    </Card>
  );
}

function PriorityTag({ number }: { number: number }) {
  const level = number % 3 === 0 ? "低" : number % 2 === 0 ? "中" : "高";
  const color = level === "高" ? "red" : level === "中" ? "gold" : "blue";
  return <Tag color={color}>{level}</Tag>;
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
