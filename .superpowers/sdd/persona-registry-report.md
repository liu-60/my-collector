# Persona registry implementation report

## Scope

- Implemented only `src/lib/personas.ts`, `src/lib/personas.test.ts`, and the persona source section in `content-skills/NOTICE.md`.
- No branch creation, Git commit, or edits to shared integration files.

## TDD evidence

### RED

Command:

```text
npx tsx --test src/lib/personas.test.ts
```

Exit code: `1`

Key output:

```text
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../src/lib/personas'
tests 1
pass 0
fail 1
```

The failure was expected because the persona registry did not exist.

### GREEN

Command:

```text
npx tsx --test src/lib/personas.test.ts
```

Exit code: `0`

Key output:

```text
pass 3
fail 0
```

Covered behavior:

- The only accepted IDs are `ai-developer`, `emotional-companion`, and `side-hustle` in stable order.
- All three prompts are distinct and include identity, audience, working method, tone, content boundary, safety boundary, and platform adaptation sections.
- Every prompt explicitly preserves `system`, `developer`, platform, safety, factual-faithfulness, and output-protocol priority.
- `getPersonaPrompt(id)` returns the selected registered prompt.

## Additional verification

Scoped type-check command:

```text
npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --skipLibCheck src/lib/personas.ts
```

Exit code: `0`.

`git diff --check` for the three scoped files also passed. A repository-wide `npx tsc --noEmit` was attempted but is currently red because other concurrent TDD tasks have intentionally added not-yet-implemented Telegram/item tests; none of its diagnostics reference the persona files.

## Files

- `src/lib/personas.ts`: strict Zod ID schema, typed definitions, three original Chinese persona prompts, and prompt lookup.
- `src/lib/personas.test.ts`: registry, boundary, completeness, distinctness, and lookup tests.
- `content-skills/NOTICE.md`: records the CC0 `f/prompts.chat` content search and `anthropics/skills` template-structure reference, with explicit no-copy scope.

## Self-review

- Kept the API minimal: one schema, one inferred ID type, one definition type, one registry, and one lookup function.
- Used no mocks or test-only production hooks.
- Prompt claims are bounded: no fabricated results, income guarantees, diagnosis, dependency, malicious activity, or platform-rule bypass.
- Platform adaptation changes presentation only; it cannot weaken factual, safety, or output constraints.
- Did not alter the pre-existing NOTICE entries, including their existing upstream-license disclosures.

