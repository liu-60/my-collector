"use client";

import { ReloadOutlined, SaveOutlined } from "@ant-design/icons";
import { App, Button, Card, Flex, Input, Space, Spin, Tabs, Tag, Typography } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PromptKey, PromptLibrary } from "@/lib/prompt";

const { Paragraph, Text, Title } = Typography;
const promptKeys: PromptKey[] = ["article_main", "article_format", "article_repair"];

export function PromptsClient() {
  const { message } = App.useApp();
  const [prompts, setPrompts] = useState<PromptLibrary | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadPrompts = useCallback(async () => {
    setLoading(true);
    const response = await fetch("/api/prompts", { cache: "no-store" });
    if (!response.ok) {
      throw new Error("提示词库加载失败");
    }
    const body = (await response.json()) as { prompts: PromptLibrary };
    setPrompts(body.prompts);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadPrompts().catch((error) => {
      setLoading(false);
      message.error(error instanceof Error ? error.message : "提示词库加载失败");
    });
  }, [loadPrompts, message]);

  const tabs = useMemo(() => {
    if (!prompts) return [];

    return promptKeys.map((key) => ({
      key,
      label: prompts[key].name,
      children: (
        <Card className="editorCard">
          <Flex justify="space-between" align="flex-start" gap={16} className="editorHeader">
            <div>
              <Title level={3}>{prompts[key].name}</Title>
              <Paragraph type="secondary">{prompts[key].description}</Paragraph>
            </div>
            <Tag color="blue">{key}</Tag>
          </Flex>
          <Input.TextArea
            value={prompts[key].content}
            onChange={(event) => updatePrompt(key, event.target.value)}
            autoSize={{ minRows: 14, maxRows: 28 }}
            spellCheck={false}
          />
          <Flex justify="space-between" className="editorMeta">
            <Text type="secondary">保存后立即用于下一次自动化 LLM 请求。</Text>
            <Text type="secondary">
              {prompts[key].updatedAt ? `更新于 ${formatTime(prompts[key].updatedAt)}` : "默认提示词"}
            </Text>
          </Flex>
        </Card>
      ),
    }));
  }, [prompts]);

  function updatePrompt(key: PromptKey, content: string) {
    setPrompts((current) => {
      if (!current) return current;
      return {
        ...current,
        [key]: {
          ...current[key],
          content,
        },
      };
    });
  }

  async function savePrompts() {
    if (!prompts) return;
    setSaving(true);
    try {
      const response = await fetch("/api/prompts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompts: Object.fromEntries(promptKeys.map((key) => [key, prompts[key].content])),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { prompts?: PromptLibrary; error?: string };
      if (!response.ok || !body.prompts) {
        throw new Error(body.error || "提示词库保存失败");
      }
      setPrompts(body.prompts);
      message.success("提示词库已保存");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "提示词库保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pageStack">
      <Flex justify="space-between" align="center" gap={16} className="pageHeader">
        <div>
          <Title level={1}>提示词模块</Title>
          <Text type="secondary">管理当前系统在请求 LLM 前会使用的全部提示词。</Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => loadPrompts()} loading={loading}>
            刷新
          </Button>
          <Button type="primary" icon={<SaveOutlined />} onClick={savePrompts} loading={saving} disabled={!prompts}>
            保存
          </Button>
        </Space>
      </Flex>

      {loading && !prompts ? (
        <Card className="sectionCard centerCard">
          <Spin />
        </Card>
      ) : (
        <Card className="sectionCard promptLibraryCard">
          <Tabs items={tabs} destroyOnHidden={false} />
        </Card>
      )}
    </div>
  );
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}
