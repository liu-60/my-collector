"use client";

import { ReloadOutlined, SaveOutlined } from "@ant-design/icons";
import { App, Button, Card, Flex, Input, InputNumber, Select, Space, Spin, Tabs, Tag, Typography } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ContentSkillSummary } from "@/lib/content-skills";
import { platformDefinitions, type PlatformId } from "@/lib/platforms";
import type { PlatformPromptLibrary, PromptKey } from "@/lib/prompt";

const { Paragraph, Text, Title } = Typography;
const promptDefinitions: Array<{ key: PromptKey; name: string; description: string }> = [
  { key: "article_main", name: "文章生成主提示词", description: "定义平台文章的内容、立场和写作风格。" },
  { key: "article_format", name: "文章输出格式约束", description: "约束正文和封面提示词的输出结构。" },
  { key: "article_repair", name: "模型输出格式修复提示词", description: "仅在输出格式不合格时修复标签结构。" },
];

export function PromptsClient() {
  const { message } = App.useApp();
  const [prompts, setPrompts] = useState<PlatformPromptLibrary | null>(null);
  const [skills, setSkills] = useState<ContentSkillSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadPrompts = useCallback(async () => {
    setLoading(true);
    const response = await fetch("/api/prompts", { cache: "no-store" });
    if (!response.ok) throw new Error("提示词库加载失败");
    const body = (await response.json()) as { prompts: PlatformPromptLibrary; skills: ContentSkillSummary[] };
    setPrompts(body.prompts);
    setSkills(body.skills);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadPrompts().catch((error) => {
      setLoading(false);
      message.error(error instanceof Error ? error.message : "提示词库加载失败");
    });
  }, [loadPrompts, message]);

  const platformTabs = useMemo(() => {
    if (!prompts) return [];

    return platformDefinitions.map((platform) => {
      const platformSkills = skills.filter((skill) => skill.platforms.includes(platform.id));
      return {
      key: platform.id,
      label: platform.label,
      children: (
        <Card className="editorCard">
          <Flex vertical gap={8} className="editorMeta">
            <div>
              <Text strong>内容 Skills</Text>
              <Paragraph type="secondary" className="compactParagraph">
                可装载、卸载或叠加该平台的内容规则；执行顺序由 Skill 优先级确定。
              </Paragraph>
            </div>
            <Select
              mode="multiple"
              allowClear
              value={prompts[platform.id].skillIds}
              placeholder={platformSkills.length ? "选择要装载的 Skills" : "当前没有适配该平台的 Skill"}
              options={platformSkills.map((skill) => ({
                value: skill.id,
                label: `${skill.name}（${skill.id}）`,
              }))}
              onChange={(skillIds) => updateSkillIds(platform.id, skillIds)}
              disabled={platformSkills.length === 0}
            />
          </Flex>
          <Tabs
            destroyOnHidden={false}
            items={promptDefinitions.map((definition) => ({
              key: definition.key,
              label: definition.name,
              children: (
                <>
                  <Flex justify="space-between" align="flex-start" gap={16} className="editorHeader">
                    <div>
                      <Title level={3}>{definition.name}</Title>
                      <Paragraph type="secondary">{definition.description}</Paragraph>
                    </div>
                    <Tag color="blue">{definition.key}</Tag>
                  </Flex>
                  <Input.TextArea
                    value={prompts[platform.id][definition.key]}
                    onChange={(event) => updatePrompt(platform.id, definition.key, event.target.value)}
                    autoSize={{ minRows: 14, maxRows: 28 }}
                    spellCheck={false}
                  />
                </>
              ),
            }))}
          />
          <Flex justify="space-between" align="center" gap={16} className="editorMeta">
            <div>
              <Text strong>润色程度</Text>
              <Paragraph type="secondary" className="compactParagraph">0 尽量保持原文，1 可在事实范围内加入鲜明判断。</Paragraph>
            </div>
            <InputNumber
              min={0}
              max={1}
              step={0.1}
              value={prompts[platform.id].polishLevel}
              onChange={(value) => {
                if (value !== null) updatePolishLevel(platform.id, value);
              }}
            />
          </Flex>
        </Card>
      ),
    };
    });
  }, [prompts, skills]);

  function updatePrompt(platform: PlatformId, key: PromptKey, content: string) {
    setPrompts((current) => current ? {
      ...current,
      [platform]: { ...current[platform], [key]: content },
    } : current);
  }

  function updatePolishLevel(platform: PlatformId, polishLevel: number) {
    setPrompts((current) => current ? {
      ...current,
      [platform]: { ...current[platform], polishLevel },
    } : current);
  }

  function updateSkillIds(platform: PlatformId, skillIds: string[]) {
    setPrompts((current) => current ? {
      ...current,
      [platform]: { ...current[platform], skillIds },
    } : current);
  }

  async function savePrompts() {
    if (!prompts) return;
    setSaving(true);
    try {
      const response = await fetch("/api/prompts", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompts }),
      });
      const body = (await response.json().catch(() => ({}))) as { prompts?: PlatformPromptLibrary; error?: string };
      if (!response.ok || !body.prompts) throw new Error(body.error || "提示词库保存失败");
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
          <Text type="secondary">按平台独立管理角色提示词、内容 Skills、格式修复和润色程度。</Text>
        </div>
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => loadPrompts()} loading={loading}>刷新</Button>
          <Button type="primary" icon={<SaveOutlined />} onClick={savePrompts} loading={saving} disabled={!prompts}>保存</Button>
        </Space>
      </Flex>

      {loading && !prompts ? (
        <Card className="sectionCard centerCard"><Spin /></Card>
      ) : (
        <Card className="sectionCard promptLibraryCard">
          <Tabs items={platformTabs} destroyOnHidden={false} />
        </Card>
      )}
    </div>
  );
}
