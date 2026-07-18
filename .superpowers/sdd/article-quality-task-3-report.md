# Task 3 Report: 质量评分与低分重写一次

## Scope

- Added `src/lib/article-quality.ts` with deterministic protocol and structure checks only.
- Updated `src/lib/llm.ts` to score the first parsed draft and perform at most one full regeneration when the score is below 80.
- Persisted quality fields from generated articles into platform artifacts through `src/lib/automation-runner.ts`.
- Extended the artifact schema without forcing legacy artifacts to have new fields.

## Quality contract

- The score checks only empty content, protocol-tag leakage, model self-reference, missing Markdown H1, and missing headings in long-form Markdown.
- It deliberately does not assess factual accuracy.
- The fixed threshold is 80. A low-scoring first draft causes one complete regeneration using the original system prompt plus source, draft, and deterministic issue messages. The second result is scored and accepted as-is, even when it remains below threshold.

## TDD evidence

- RED: `node --import tsx --test src/lib/article-quality.test.ts src/lib/llm.test.ts` failed before implementation because `article-quality` did not exist and the generator made only one completion call instead of the required quality revision.
- GREEN: focused quality, generator, artifact persistence, and schema tests pass.

## Verification

- `node --import tsx --test src/lib/article-quality.test.ts src/lib/llm.test.ts src/lib/types.test.ts src/lib/automation-runner-quality.test.ts`
  - PASS: 16/16
- `npm run typecheck`
  - PASS
- `git diff --check -- src/lib/article-quality.ts src/lib/article-quality.test.ts src/lib/llm.ts src/lib/llm.test.ts src/lib/types.ts src/lib/types.test.ts src/lib/automation-runner.ts src/lib/automation-runner-quality.test.ts`
  - PASS (only pre-existing line-ending warnings)

## Integration note

This task continues to use the current `getPlatformPromptContext` / `composeArticleSystemPrompt` API, as instructed. It does not modify Task 2 composition files; root can switch the single `systemPrompt` source to the unified composition resolver during integration.
