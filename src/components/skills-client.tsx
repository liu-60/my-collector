"use client";

import { ReloadOutlined } from "@ant-design/icons";
import { App, Button, Card, Flex, List, Space, Spin, Tag, Typography } from "antd";
import { useCallback, useEffect, useState } from "react";
import type { ContentSkillSummary } from "@/lib/content-skills";
import { platformDefinitions } from "@/lib/platforms";

const { Link, Paragraph, Text, Title } = Typography;

export function SkillsClient() {
  const { message } = App.useApp();
  const [skills, setSkills] = useState<ContentSkillSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const loadSkills = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/skills", { cache: "no-store" });
      const body = (await response.json().catch(() => ({}))) as { skills?: ContentSkillSummary[]; error?: string };
      if (!response.ok || !body.skills) throw new Error(body.error || "Skills 加载失败");
      setSkills(body.skills);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSkills().catch((error) => message.error(error instanceof Error ? error.message : "Skills 加载失败"));
  }, [loadSkills, message]);

  return (
    <div className="pageStack">
      <Flex justify="space-between" align="center" gap={16} className="pageHeader">
        <div>
          <Title level={1}>Skills 模块</Title>
          <Text type="secondary">查看已安装的内容能力；在提示词模块中按平台装载、卸载和叠加。</Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={loadSkills} loading={loading}>刷新</Button>
      </Flex>

      <Card className="sectionCard">
        {loading && skills.length === 0 ? <Flex justify="center"><Spin /></Flex> : (
          <List
            grid={{ gutter: 16, xs: 1, md: 2 }}
            dataSource={skills}
            locale={{ emptyText: "尚未安装内容 Skill" }}
            renderItem={(skill) => (
              <List.Item>
                <Card title={skill.name} extra={<Tag color="blue">v{skill.version}</Tag>}>
                  <Paragraph>{skill.description}</Paragraph>
                  <Space wrap>
                    {skill.platforms.map((platform) => (
                      <Tag key={platform} color="geekblue">
                        {platformDefinitions.find((entry) => entry.id === platform)?.label || platform}
                      </Tag>
                    ))}
                    <Tag>{skill.outputFormat}</Tag>
                    <Tag>{skill.capability}</Tag>
                  </Space>
                  <Paragraph className="compactParagraph">
                    <Text type="secondary">ID：{skill.id} · 优先级：{skill.priority}</Text>
                  </Paragraph>
                  <Link href={skill.source.url} target="_blank" rel="noreferrer">查看来源与能力边界</Link>
                </Card>
              </List.Item>
            )}
          />
        )}
      </Card>

      <Card className="sectionCard" title="扩展方式">
        <Paragraph>
          在仓库 <Text code>content-skills/</Text> 下新增带 <Text code>manifest.json</Text> 与
          <Text code> SKILL.md</Text> 的目录即可自动发现；Skill 文件只读装载，不会复制进平台发布物料目录。
        </Paragraph>
      </Card>
    </div>
  );
}
