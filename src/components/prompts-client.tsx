"use client";

import { ReloadOutlined, SaveOutlined } from "@ant-design/icons";
import {
  App,
  Button,
  Card,
  Collapse,
  Flex,
  Input,
  InputNumber,
  Row,
  Col,
  Segmented,
  Select,
  Space,
  Spin,
  Tabs,
  Tag,
  Typography,
} from "antd";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PromptStudioPreview } from "@/components/prompt-studio-preview";
import type { ContentSkillSummary } from "@/lib/content-skills";
import type { PromptComposition } from "@/lib/prompt-composition";
import type { PromptStudioLibrary } from "@/lib/prompt-studio";
import { platformsForBot, promptRecipeKey } from "@/lib/prompt-studio-ui";
import { platformDefinitions, type PlatformId } from "@/lib/platforms";
import type { PublicTelegramBotBinding } from "@/lib/telegram-bots";

const { Paragraph, Text, Title } = Typography;
const promptDefinitions = [
  { key: "article_main", name: "文章生成主提示词", description: "定义平台文章的内容目标、立场与写作风格。" },
  { key: "article_format", name: "文章输出格式约束", description: "约束正文、图片提示词与平台交付的结构。" },
  { key: "article_repair", name: "格式修复提示词", description: "仅在模型输出不符合协议时用于修复标签结构。" },
] as const;

type PromptStudioResponse = {
  library: PromptStudioLibrary;
  bots: PublicTelegramBotBinding[];
  skills: ContentSkillSummary[];
};

export function PromptsClient() {
  const { message } = App.useApp();
  const [savedLibrary, setSavedLibrary] = useState<PromptStudioLibrary | null>(null);
  const [draftLibrary, setDraftLibrary] = useState<PromptStudioLibrary | null>(null);
  const [bots, setBots] = useState<PublicTelegramBotBinding[]>([]);
  const [skills, setSkills] = useState<ContentSkillSummary[]>([]);
  const [selectedBotKey, setSelectedBotKey] = useState<string>();
  const [selectedPlatformId, setSelectedPlatformId] = useState<PlatformId>();
  const [composition, setComposition] = useState<PromptComposition | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const dirty = Boolean(savedLibrary && draftLibrary && JSON.stringify(savedLibrary) !== JSON.stringify(draftLibrary));
  const dirtyRef = useRef(dirty);
  const selectedBotKeyRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  useEffect(() => {
    selectedBotKeyRef.current = selectedBotKey;
  }, [selectedBotKey]);

  const selectedBot = bots.find((bot) => bot.key === selectedBotKey);
  const mappedPlatforms = selectedBot ? platformsForBot(selectedBot) : [];
  const editablePlatforms = platformDefinitions.map((platform) => platform.id);
  const selectedPlatformIsMapped = Boolean(selectedPlatformId && mappedPlatforms.includes(selectedPlatformId));
  const selectedPersona = selectedBot ? draftLibrary?.personas[selectedBot.personaId] : undefined;
  const selectedPlatform = selectedPlatformId ? draftLibrary?.platforms[selectedPlatformId] : undefined;
  const selectedRecipe = selectedBot && selectedPlatformId && draftLibrary
    ? draftLibrary.recipes[promptRecipeKey(selectedBot.personaId, selectedPlatformId)]
    : undefined;
  const compatibleSkills = useMemo(
    () => selectedPlatformId ? skills.filter((skill) => skill.platforms.includes(selectedPlatformId)) : [],
    [selectedPlatformId, skills],
  );

  const loadStudio = useCallback(async (protectDirty = true) => {
    if (protectDirty && dirtyRef.current && !window.confirm("未保存的编辑将被重新加载覆盖，是否继续？")) return;

    setLoading(true);
    try {
      const response = await fetch("/api/prompt-studio", { cache: "no-store" });
      const body = (await response.json().catch(() => ({}))) as Partial<PromptStudioResponse> & { error?: string };
      if (!response.ok || !body.library || !body.bots || !body.skills) {
        throw new Error(body.error || "提示词工作台加载失败");
      }

      const library = structuredClone(body.library);
      setSavedLibrary(library);
      setDraftLibrary(structuredClone(library));
      setBots(body.bots);
      setSkills(body.skills);
      const nextBot = body.bots.find((bot) => bot.key === selectedBotKeyRef.current) ?? body.bots[0];
      setSelectedBotKey(nextBot?.key);
      setSelectedPlatformId(nextBot ? platformsForBot(nextBot)[0] ?? platformDefinitions[0]?.id : undefined);
      setComposition(null);
      setPreviewError(null);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "提示词工作台加载失败");
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void loadStudio(false);
  }, [loadStudio]);

  useEffect(() => {
    function protectBeforeUnload(event: BeforeUnloadEvent) {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("beforeunload", protectBeforeUnload);
    return () => window.removeEventListener("beforeunload", protectBeforeUnload);
  }, []);

  useEffect(() => {
    if (!selectedBot || !selectedPlatformId || !draftLibrary) return;
    if (!selectedPlatformIsMapped) {
      setComposition(null);
      setPreviewError("此平台当前未关联该机器人；提示词仍会保留，重新关联后即可自动使用。");
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const response = await fetch("/api/prompt-studio/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ botKey: selectedBot.key, platformId: selectedPlatformId, library: draftLibrary }),
        });
        const body = (await response.json().catch(() => ({}))) as { composition?: PromptComposition; error?: string };
        if (!response.ok || !body.composition) throw new Error(body.error || "提示词预览生成失败");
        if (!cancelled) {
          setComposition(body.composition);
          setPreviewError(null);
        }
      } catch (error) {
        if (!cancelled) setPreviewError(error instanceof Error ? error.message : "提示词预览生成失败");
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [draftLibrary, selectedBot, selectedPlatformId, selectedPlatformIsMapped]);

  function protectSwitch(nextValue: string, commit: () => void) {
    if (nextValue === selectedBotKey || nextValue === selectedPlatformId) return;
    if (dirty) {
      message.warning("当前有未保存修改，请先保存或重新加载后再切换路由。");
      return;
    }
    commit();
  }

  function updatePersonaPrompt(prompt: string) {
    if (!selectedBot) return;
    const personaId = selectedBot.personaId;
    setDraftLibrary((current) => current ? {
      ...current,
      personas: { ...current.personas, [personaId]: { ...current.personas[personaId], prompt } },
    } : current);
  }

  function updatePlatformPrompt(key: (typeof promptDefinitions)[number]["key"], content: string) {
    if (!selectedPlatformId) return;
    setDraftLibrary((current) => current ? {
      ...current,
      platforms: { ...current.platforms, [selectedPlatformId]: { ...current.platforms[selectedPlatformId], [key]: content } },
    } : current);
  }

  function updatePolishLevel(polishLevel: number) {
    if (!selectedPlatformId) return;
    setDraftLibrary((current) => current ? {
      ...current,
      platforms: { ...current.platforms, [selectedPlatformId]: { ...current.platforms[selectedPlatformId], polishLevel } },
    } : current);
  }

  function updateRecipe(input: Partial<{ skillIds: string[]; instruction: string }>) {
    if (!selectedBot || !selectedPlatformId) return;
    const key = promptRecipeKey(selectedBot.personaId, selectedPlatformId);
    setDraftLibrary((current) => current ? {
      ...current,
      recipes: { ...current.recipes, [key]: { ...current.recipes[key], ...input } },
    } : current);
  }

  async function saveStudio() {
    if (!draftLibrary) return;
    setSaving(true);
    try {
      const response = await fetch("/api/prompt-studio", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ library: draftLibrary }),
      });
      const body = (await response.json().catch(() => ({}))) as { library?: PromptStudioLibrary; error?: string };
      if (!response.ok || !body.library) throw new Error(body.error || "提示词工作台保存失败");
      const library = structuredClone(body.library);
      setSavedLibrary(library);
      setDraftLibrary(structuredClone(library));
      message.success("提示词已写入 config/prompt-studio.json，后续入队任务将使用新版本。");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "提示词工作台保存失败");
    } finally {
      setSaving(false);
    }
  }

  const platformOptions = editablePlatforms.map((platformId) => ({
    label: `${platformDefinitions.find((platform) => platform.id === platformId)?.label || platformId}${mappedPlatforms.includes(platformId) ? "（已关联）" : "（未关联，保留）"}`,
    value: platformId,
  }));

  const editorItems = selectedBot && selectedPersona && selectedPlatform && selectedRecipe ? [
    {
      key: "persona",
      label: `人格模块：${selectedPersona.name}`,
      children: (
        <Flex vertical gap={8}>
          <Text type="secondary">{selectedPersona.description}</Text>
          <Input.TextArea value={selectedPersona.prompt} onChange={(event) => updatePersonaPrompt(event.target.value)} autoSize={{ minRows: 10, maxRows: 24 }} />
        </Flex>
      ),
    },
    {
      key: "platform",
      label: `平台模块：${platformOptions.find((option) => option.value === selectedPlatformId)?.label}`,
      children: (
        <Flex vertical gap={16}>
          <Tabs
            items={promptDefinitions.map((definition) => ({
              key: definition.key,
              label: definition.name,
              children: (
                <Flex vertical gap={8}>
                  <Text type="secondary">{definition.description}</Text>
                  <Input.TextArea value={selectedPlatform[definition.key]} onChange={(event) => updatePlatformPrompt(definition.key, event.target.value)} autoSize={{ minRows: 9, maxRows: 20 }} />
                </Flex>
              ),
            }))}
          />
          <Flex justify="space-between" align="center" gap={16} className="editorMeta">
            <div>
              <Text strong>润色程度</Text>
              <Paragraph type="secondary" className="compactParagraph">0 尽量保持原文，1 可在事实范围内加入鲜明判断。</Paragraph>
            </div>
            <InputNumber min={0} max={1} step={0.1} value={selectedPlatform.polishLevel} onChange={(value) => value !== null && updatePolishLevel(value)} />
          </Flex>
        </Flex>
      ),
    },
    {
      key: "recipe",
      label: "组合补充与 Skills",
      children: (
        <Flex vertical gap={12}>
          <div>
            <Text strong>组合补充指令</Text>
            <Paragraph type="secondary" className="compactParagraph">仅补充当前人格 × 平台组合的独特要求，优先级低于平台协议。</Paragraph>
          </div>
          <Input.TextArea value={selectedRecipe.instruction} onChange={(event) => updateRecipe({ instruction: event.target.value })} autoSize={{ minRows: 4, maxRows: 10 }} />
          <div>
            <Text strong>启用的内容 Skills</Text>
            <Paragraph type="secondary" className="compactParagraph">仅显示与当前机器人关联平台兼容的 Skills；执行顺序按优先级自动排序。</Paragraph>
          </div>
          <Select
            mode="multiple"
            allowClear
            value={selectedRecipe.skillIds}
            placeholder={compatibleSkills.length ? "选择要组装的 Skills" : "当前平台没有可用 Skills"}
            options={compatibleSkills.map((skill) => ({ value: skill.id, label: `${skill.name} · 优先级 ${skill.priority}` }))}
            onChange={(skillIds) => updateRecipe({ skillIds })}
            disabled={compatibleSkills.length === 0}
          />
          <Space wrap>
            {compatibleSkills.map((skill) => (
              <Tag key={skill.id} color={selectedRecipe.skillIds.includes(skill.id) ? "blue" : "default"}>
                {skill.name} · P{skill.priority} · <a href={skill.source.url} target="_blank" rel="noreferrer">来源</a>
              </Tag>
            ))}
          </Space>
        </Flex>
      ),
    },
  ] : [];

  return (
    <div className="pageStack">
      <Flex justify="space-between" align="center" gap={16} className="pageHeader">
        <div>
          <Title level={1}>提示词工作台</Title>
          <Text type="secondary">直接编辑工程内 config/prompt-studio.json；机器人路由在系统设置维护，断开平台不会删除其提示词。</Text>
        </div>
        <Space>
          {dirty ? <Tag color="gold">有未保存修改</Tag> : <Tag color="green">已保存</Tag>}
          <Button icon={<ReloadOutlined />} onClick={() => void loadStudio()} loading={loading}>重新加载</Button>
          <Button type="primary" icon={<SaveOutlined />} onClick={() => void saveStudio()} loading={saving} disabled={!draftLibrary || !dirty}>保存</Button>
        </Space>
      </Flex>

      {loading && !draftLibrary ? <Card className="sectionCard centerCard"><Spin /></Card> : (
        <Row gutter={[16, 16]}>
          <Col xs={24} lg={14}>
            <Flex vertical gap={16}>
              <Card className="sectionCard" title="发布路由（在系统设置维护）">
                <Flex vertical gap={12}>
                  <Select
                    value={selectedBotKey}
                    options={bots.map((bot) => ({
                      value: bot.key,
                      label: `${bot.key} · ${draftLibrary?.personas[bot.personaId]?.name || bot.personaId} · ${bot.platforms.length} 个平台`,
                    }))}
                    onChange={(nextBotKey) => protectSwitch(nextBotKey, () => {
                      const nextBot = bots.find((bot) => bot.key === nextBotKey);
                      setSelectedBotKey(nextBotKey);
                      setSelectedPlatformId(nextBot ? platformsForBot(nextBot)[0] ?? platformDefinitions[0]?.id : undefined);
                    })}
                    placeholder="选择机器人"
                  />
                  {selectedBot ? (
                    <Space wrap>
                      <Tag color="blue">机器人：{selectedBot.key}</Tag>
                      <Tag color="purple">人格：{draftLibrary?.personas[selectedBot.personaId]?.name || selectedBot.personaId}</Tag>
                      {mappedPlatforms.map((platformId) => <Tag key={platformId}>{platformDefinitions.find((platform) => platform.id === platformId)?.label || platformId}</Tag>)}
                    </Space>
                  ) : <Text type="secondary">没有可用机器人路由。</Text>}
                  <Text type="secondary">平台由机器人配置决定，令牌和聊天 ID 不会显示或编辑。</Text>
                </Flex>
              </Card>

              <Card className="sectionCard" title="目标平台">
                <Flex vertical gap={8}>
                  <Segmented
                    block
                    value={selectedPlatformId}
                    options={platformOptions}
                    onChange={(nextPlatformId) => protectSwitch(String(nextPlatformId), () => setSelectedPlatformId(nextPlatformId as PlatformId))}
                  />
                  <Text type="secondary">未关联的平台仍可编辑并保存在工程文件中；只有关联后才会参与自动发布与组装预览。</Text>
                </Flex>
              </Card>

              <Card className="sectionCard" title="可编辑模块">
                <Collapse items={editorItems} defaultActiveKey={["persona", "platform", "recipe"]} />
              </Card>
            </Flex>
          </Col>
          <Col xs={24} lg={10}>
            <PromptStudioPreview composition={composition} loading={previewLoading} error={previewError} />
            <Card className="sectionCard qualityRulesCard" size="small" title="生成质量自测规则">
              <Text type="secondary">生成后会检查标签协议、AI 自述泄漏、标题与基本结构；低于 80 分仅自动重写一次。此分数衡量交付结构，不替代事实核验。</Text>
            </Card>
          </Col>
        </Row>
      )}
    </div>
  );
}
