"use client";

import { Alert, Card, Collapse, Empty, Flex, Spin, Tag, Typography } from "antd";
import type { PromptComposition } from "@/lib/prompt-composition";

const { Paragraph, Text } = Typography;

export function PromptStudioPreview({
  composition,
  loading,
  error,
}: {
  composition: PromptComposition | null;
  loading: boolean;
  error: string | null;
}) {
  return (
    <Card className="sectionCard promptStudioPreview" title="最终组装预览" extra={composition ? <Tag color="blue">{composition.outputFormat}</Tag> : null}>
      <Flex vertical gap={12}>
        <Text type="secondary">预览使用当前草稿组装；保存前不会影响自动发布。</Text>
        {error ? <Alert type="error" showIcon message="预览生成失败" description={error} /> : null}
        {loading ? <Spin tip="正在组装提示词…" /> : null}
        {composition ? (
          <>
            <Collapse
              items={composition.modules.map((module, index) => ({
                key: `${module.kind}-${module.id}`,
                label: `${index + 1}. ${module.label}`,
                children: <Paragraph className="promptPreviewContent">{module.content}</Paragraph>,
              }))}
            />
            <Card size="small" title="格式修复提示词">
              <Paragraph className="promptPreviewContent">{composition.repairPrompt}</Paragraph>
            </Card>
          </>
        ) : !loading ? <Empty description="选择机器人和平台后查看最终提示词" /> : null}
      </Flex>
    </Card>
  );
}
