"use client";

import {
  CloudServerOutlined,
  ReloadOutlined,
  RobotOutlined,
  RocketOutlined,
  SaveOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import {
  Alert,
  App,
  Button,
  Card,
  Checkbox,
  Col,
  Divider,
  Flex,
  Form,
  Input,
  Row,
  Space,
  Switch,
  Tag,
  Typography,
} from "antd";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { PublicAppConfig } from "@/lib/app-config";
import { orderPublishPlatforms, platformDefinitions, type PlatformId } from "@/lib/platforms";

const { Paragraph, Text, Title } = Typography;

type SettingsFormValues = Omit<PublicAppConfig, "llmApiKeyConfigured" | "imageApiKeyConfigured"> & {
  llmApiKey?: string;
  imageApiKey?: string;
};

type BotRouting = {
  key: string;
  personaId: "ai-developer" | "emotional-companion" | "side-hustle";
  platforms: PlatformId[];
};

const personaLabels: Record<BotRouting["personaId"], string> = {
  "ai-developer": "专业 AI 开发",
  "emotional-companion": "情感陪伴",
  "side-hustle": "副业搞钱",
};

const platformDefinitionById = new Map(platformDefinitions.map((platform) => [platform.id, platform]));
const publishPlatformOptions = orderPublishPlatforms(platformDefinitions.map((platform) => platform.id)).map((id) => {
  const platform = platformDefinitionById.get(id)!;
  return { label: platform.label, value: platform.id };
});

export function SettingsClient() {
  const { message } = App.useApp();
  const [form] = Form.useForm<SettingsFormValues>();
  const [config, setConfig] = useState<PublicAppConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [botRoutings, setBotRoutings] = useState<BotRouting[]>([]);
  const [savedBotRoutings, setSavedBotRoutings] = useState<BotRouting[]>([]);
  const [botRoutingLoading, setBotRoutingLoading] = useState(true);
  const [botRoutingSaving, setBotRoutingSaving] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    const response = await fetch("/api/config", { cache: "no-store" });
    if (!response.ok) {
      throw new Error("系统设置加载失败");
    }
    const body = (await response.json()) as { config: PublicAppConfig };
    setConfig(body.config);
    form.setFieldsValue({
      ...body.config,
      llmApiKey: "",
      imageApiKey: "",
    });
    setLoading(false);
  }, [form]);

  const loadBotRoutings = useCallback(async () => {
    setBotRoutingLoading(true);
    try {
      const response = await fetch("/api/telegram-bot-routing", { cache: "no-store" });
      const body = (await response.json().catch(() => ({}))) as { bots?: BotRouting[]; error?: string };
      if (!response.ok || !body.bots) throw new Error(body.error || "机器人发布路由加载失败");
      setBotRoutings(body.bots);
      setSavedBotRoutings(body.bots);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "机器人发布路由加载失败");
    } finally {
      setBotRoutingLoading(false);
    }
  }, [message]);

  useEffect(() => {
    loadConfig().catch((error) => {
      setLoading(false);
      message.error(error instanceof Error ? error.message : "系统设置加载失败");
    });
  }, [loadConfig, message]);

  useEffect(() => {
    void loadBotRoutings();
  }, [loadBotRoutings]);

  function updateBotRouting(key: string, platforms: PlatformId[]) {
    setBotRoutings((current) => current.map((bot) => bot.key === key ? { ...bot, platforms } : bot));
  }

  async function saveBotRoutings() {
    setBotRoutingSaving(true);
    try {
      const response = await fetch("/api/telegram-bot-routing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bots: botRoutings.map(({ key, platforms }) => ({ key, platforms })) }),
      });
      const body = (await response.json().catch(() => ({}))) as { bots?: BotRouting[]; error?: string };
      if (!response.ok || !body.bots) throw new Error(body.error || "机器人发布路由保存失败");
      setBotRoutings(body.bots);
      setSavedBotRoutings(body.bots);
      message.success("机器人平台路由已保存到工程文件");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "机器人发布路由保存失败");
    } finally {
      setBotRoutingSaving(false);
    }
  }

  const botRoutingDirty = JSON.stringify(botRoutings) !== JSON.stringify(savedBotRoutings);
  const hasBotWithoutPlatform = botRoutings.some((bot) => bot.platforms.length === 0);

  function reloadBotRoutings() {
    if (botRoutingDirty && !window.confirm("未保存的机器人平台修改会被重新加载覆盖，是否继续？")) return;
    void loadBotRoutings();
  }

  async function saveSettings(values: SettingsFormValues) {
    setSaving(true);
    const payload: Partial<SettingsFormValues> & { publishPlatform?: string } = {
      ...values,
      publishPlatform: values.publishPlatforms?.[0] || "wechat",
    };

    if (!payload.llmApiKey) delete payload.llmApiKey;
    if (!payload.imageApiKey) delete payload.imageApiKey;

    try {
      const response = await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => ({}))) as { config?: PublicAppConfig; error?: string };
      if (!response.ok || !body.config) {
        throw new Error(body.error || "系统设置保存失败");
      }
      setConfig(body.config);
      form.setFieldsValue({
        ...body.config,
        llmApiKey: "",
        imageApiKey: "",
      });
      message.success("系统设置已保存");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "系统设置保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pageStack">
      <Flex justify="space-between" align="center" gap={16} className="pageHeader">
        <div>
          <Title level={1}>系统设置</Title>
          <Text type="secondary">集中维护模型、图片生成、发布平台和本机依赖启动方式。</Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => {
          void loadConfig();
          reloadBotRoutings();
        }} loading={loading || botRoutingLoading}>
          刷新
        </Button>
      </Flex>

      <Alert
        className="infoBand"
        type="info"
        showIcon
        title="一条命令启动全部依赖"
        description={
          <Space orientation="vertical" size={4}>
            <Text code>npm run dev:all</Text>
            <Text type="secondary">
              会启动持久化 Redis、Next.js、Telegram 接收器、Edge 调试端口和公网映射；Redis 数据保存在项目 .redis 目录。
            </Text>
          </Space>
        }
      />

      <Form
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={saveSettings}
        disabled={loading}
      >
        <Card className="sectionCard" title={<SectionTitle icon={<CloudServerOutlined />} text="LLM 配置" />}>
          <Row gutter={[16, 0]}>
            <Col xs={24} lg={12}>
              <Form.Item
                name="llmApiBaseUrl"
                label="LLM 请求地址"
                rules={[{ required: true, message: "请输入 LLM 请求地址" }]}
              >
                <Input placeholder="https://example.com/v1" />
              </Form.Item>
            </Col>
            <Col xs={24} lg={12}>
              <Form.Item name="llmModel" label="LLM 模型" rules={[{ required: true, message: "请输入模型名称" }]}>
                <Input placeholder="DeepSeek-V4" />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item
                name="llmApiKey"
                label="LLM API Key"
                extra={config?.llmApiKeyConfigured ? "已配置，留空保存时保持原密钥不变。" : "尚未配置。"}
              >
                <Input.Password placeholder={config?.llmApiKeyConfigured ? "********" : "请输入 API Key"} />
              </Form.Item>
            </Col>
          </Row>
        </Card>

        <Card className="sectionCard" title={<SectionTitle icon={<ThunderboltOutlined />} text="图片生成配置" />}>
          <Form.Item name="imageGenerationEnabled" valuePropName="checked" label="启用图片生成">
            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
          </Form.Item>
          <Row gutter={[16, 0]}>
            <Col xs={24} lg={12}>
              <Form.Item
                name="imageApiBaseUrl"
                label="图片模型请求地址"
                rules={[{ required: true, message: "请输入图片模型请求地址" }]}
              >
                <Input placeholder="https://api.x6m6x.com/v1" />
              </Form.Item>
            </Col>
            <Col xs={24} lg={12}>
              <Form.Item
                name="imageModel"
                label="图片模型"
                rules={[{ required: true, message: "请输入图片模型名称" }]}
              >
                <Input placeholder="gpt-image-2" />
              </Form.Item>
            </Col>
            <Col xs={24}>
              <Form.Item
                name="imageApiKey"
                label="图片模型 API Key"
                extra={config?.imageApiKeyConfigured ? "已配置，留空保存时保持原密钥不变。" : "尚未配置。"}
              >
                <Input.Password placeholder={config?.imageApiKeyConfigured ? "********" : "请输入 API Key"} />
              </Form.Item>
            </Col>
          </Row>
        </Card>

        <Card className="sectionCard" title={<SectionTitle icon={<RocketOutlined />} text="发布配置" />}>
          <Form.Item name="autoPublishEnabled" valuePropName="checked" label="采集完成后自动发布">
            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
          </Form.Item>
          <Form.Item
            name="publishPlatforms"
            label="启用发布平台"
            rules={[{ required: true, message: "至少选择一个发布平台" }]}
          >
            <Checkbox.Group options={publishPlatformOptions} />
          </Form.Item>
          <Form.Item
            name="contentFactoryDir"
            label="content-factory 项目目录"
            rules={[{ required: true, message: "请输入 content-factory 项目目录" }]}
          >
            <Input placeholder="C:\Users\Administrator\Documents\content-factory" />
          </Form.Item>
          <Divider />
          <Paragraph type="secondary" className="compactParagraph">
            点击发布时会按当前勾选的平台串行执行，微信公众号固定最后；尚未接入录入脚本的平台会明确报错。
          </Paragraph>
        </Card>

        <Card className="sectionCard" title={<SectionTitle icon={<RobotOutlined />} text="机器人发布平台" />} loading={botRoutingLoading}>
          <Flex vertical gap={12}>
            <Alert
              type="info"
              showIcon
              title="工程级路由配置"
              description="保存到 config/telegram-bot-routing.json。断开平台只影响后续自动入队，提示词文件会保留，重新关联后可直接复用。"
            />
            {botRoutings.map((bot) => (
              <Card
                key={bot.key}
                size="small"
                type="inner"
                title={<Space><Text strong>{bot.key}</Text><Tag color="purple">{personaLabels[bot.personaId]}</Tag></Space>}
              >
                <Checkbox.Group
                  options={publishPlatformOptions}
                  value={bot.platforms}
                  onChange={(values) => updateBotRouting(bot.key, values as PlatformId[])}
                />
              </Card>
            ))}
            <Flex justify="space-between" align="center" gap={16}>
              <Text type={hasBotWithoutPlatform ? "danger" : "secondary"}>
                {hasBotWithoutPlatform
                  ? "每个机器人至少保留一个发布平台后才能保存。"
                  : "令牌和聊天白名单继续由环境变量或密钥文件管理，不会写入工程配置。"}
              </Text>
              <Button type="primary" icon={<SaveOutlined />} onClick={() => void saveBotRoutings()} loading={botRoutingSaving} disabled={!botRoutings.length || hasBotWithoutPlatform || !botRoutingDirty}>
                保存机器人路由
              </Button>
            </Flex>
          </Flex>
        </Card>

        <Flex justify="flex-end">
          <Button type="primary" htmlType="submit" icon={<SaveOutlined />} loading={saving}>
            保存设置
          </Button>
        </Flex>
      </Form>
    </div>
  );
}

function SectionTitle({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <Space>
      {icon}
      <span>{text}</span>
    </Space>
  );
}
