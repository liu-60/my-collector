import {
  contentSkillManifestSchema,
  loadPlatformContentSkills,
  renderContentSkillsPrompt,
  type ContentOutputFormat,
  type ContentSkill,
} from "./content-skills";
import { personaIdSchema, type PersonaId } from "./personas";
import {
  getPromptStudioLibrary,
  promptStudioLibrarySchema,
  recipeKey,
  type PromptRecipe,
  type PromptStudioLibrary,
} from "./prompt-studio";
import { platformIdSchema, type PlatformId } from "./platforms";

export type PromptCompositionModuleKind =
  | "platform-main"
  | "persona"
  | "recipe"
  | "skills"
  | "platform-format";

export type PromptCompositionModule = {
  kind: PromptCompositionModuleKind;
  id: string;
  label: string;
  content: string;
};

export type PromptComposition = {
  systemPrompt: string;
  repairPrompt: string;
  modules: PromptCompositionModule[];
  outputFormat: ContentOutputFormat;
};

export type PromptCompositionInput = {
  library: PromptStudioLibrary;
  personaId: PersonaId;
  platformId: PlatformId;
  skills: ContentSkill[];
};

export type ResolvePromptCompositionInput = {
  personaId: PersonaId;
  platformId: PlatformId;
  library?: PromptStudioLibrary;
};

export function composePromptComposition(input: PromptCompositionInput): PromptComposition {
  const context = resolveLibraryContext(input.library, input.personaId, input.platformId);
  const skills = validateAndOrderSkills(input.skills, context.recipe, context.personaId, context.platformId);
  const skillContent = renderContentSkillsPrompt(skills);
  const modules: PromptCompositionModule[] = [
    module("platform-main", context.platformId, "平台主模块", context.platform.article_main),
    module("persona", context.persona.id, "人格", `<PERSONA id="${context.persona.id}">\n${context.persona.prompt}\n</PERSONA>`),
    ...(context.recipe.instruction.trim()
      ? [module("recipe", recipeKey(context.personaId, context.platformId), "组合补充指令", context.recipe.instruction.trim())]
      : []),
    ...(skillContent ? [module("skills", skills.map((skill) => skill.manifest.id).join(","), "Skills", skillContent)] : []),
    module(
      "platform-format",
      context.platformId,
      "平台输出协议",
      `${context.platform.article_format}\n\n润色程度：${context.platform.polishLevel}。0 表示尽量保持原文，1 表示可在事实范围内加入鲜明判断；不得虚构。`,
    ),
  ];

  return {
    systemPrompt: modules.map((item) => item.content).join("\n\n"),
    repairPrompt: context.platform.article_repair,
    modules,
    outputFormat: skills[0]?.manifest.outputFormat ?? fallbackOutputFormat(context.platformId),
  };
}

export async function resolvePromptComposition(input: ResolvePromptCompositionInput): Promise<PromptComposition> {
  const library = input.library ?? await getPromptStudioLibrary();
  const context = resolveLibraryContext(library, input.personaId, input.platformId);
  const loaded = await loadPlatformContentSkills({
    platform: context.platformId,
    skillIds: context.recipe.skillIds,
    fallbackOutputFormat: fallbackOutputFormat(context.platformId),
  });

  return composePromptComposition({
    library,
    personaId: input.personaId,
    platformId: input.platformId,
    skills: loaded.skills,
  });
}

function resolveLibraryContext(libraryInput: unknown, personaInput: unknown, platformInput: unknown) {
  const personaResult = personaIdSchema.safeParse(personaInput);
  if (!personaResult.success) throw new Error(`Invalid persona "${String(personaInput)}"`);
  const platformResult = platformIdSchema.safeParse(platformInput);
  if (!platformResult.success) throw new Error(`Invalid platform "${String(platformInput)}"`);

  const libraryResult = promptStudioLibrarySchema.safeParse(libraryInput);
  if (!libraryResult.success) {
    throw new Error(
      `Invalid prompt studio library for persona "${personaResult.data}" and platform "${platformResult.data}"`,
      { cause: libraryResult.error },
    );
  }

  const personaId = personaResult.data;
  const platformId = platformResult.data;
  const persona = libraryResult.data.personas[personaId];
  const platform = libraryResult.data.platforms[platformId];
  const recipe = libraryResult.data.recipes[recipeKey(personaId, platformId)];
  if (!persona || !platform || !recipe) {
    throw new Error(`Missing prompt composition for persona "${personaId}" and platform "${platformId}"`);
  }

  return { personaId, platformId, persona, platform, recipe };
}

function validateAndOrderSkills(
  inputSkills: ContentSkill[],
  recipe: PromptRecipe,
  personaId: PersonaId,
  platformId: PlatformId,
): ContentSkill[] {
  const configuredIds = recipe.skillIds;
  const duplicateConfiguredId = firstDuplicate(configuredIds);
  if (duplicateConfiguredId) {
    throw new Error(`Recipe for persona "${personaId}" and platform "${platformId}" repeats Skill "${duplicateConfiguredId}"`);
  }

  const skills = inputSkills.map((skill, index) => {
    const manifestResult = contentSkillManifestSchema.safeParse(skill?.manifest);
    if (!manifestResult.success) {
      throw new Error(`Invalid Skill at index ${index} for persona "${personaId}" and platform "${platformId}"`, {
        cause: manifestResult.error,
      });
    }
    const manifest = manifestResult.data;
    if (!manifest.platforms.includes(platformId)) {
      throw new Error(`Skill "${manifest.id}" does not support platform "${platformId}"`);
    }
    return { ...skill, manifest };
  });
  const providedIds = skills.map((skill) => skill.manifest.id);
  const duplicateProvidedId = firstDuplicate(providedIds);
  if (duplicateProvidedId) {
    throw new Error(`Skill "${duplicateProvidedId}" is duplicated for platform "${platformId}"`);
  }
  if (!sameSkillSet(configuredIds, providedIds)) {
    throw new Error(
      `Skills for persona "${personaId}" and platform "${platformId}" must match recipe: expected [${configuredIds.join(", ")}], received [${providedIds.join(", ")}]`,
    );
  }

  const outputFormats = new Set(skills.map((skill) => skill.manifest.outputFormat));
  if (outputFormats.size > 1) {
    throw new Error(`Skills [${providedIds.join(", ")}] have conflicting output formats for platform "${platformId}"`);
  }

  return [...skills].sort((left, right) =>
    left.manifest.priority - right.manifest.priority || left.manifest.id.localeCompare(right.manifest.id));
}

function firstDuplicate(values: string[]): string | undefined {
  const seen = new Set<string>();
  return values.find((value) => seen.size === seen.add(value).size);
}

function sameSkillSet(left: string[], right: string[]) {
  return left.length === right.length && left.every((id) => right.includes(id));
}

function module(
  kind: PromptCompositionModuleKind,
  id: string,
  label: string,
  content: string,
): PromptCompositionModule {
  return { kind, id, label, content };
}

function fallbackOutputFormat(platformId: PlatformId): ContentOutputFormat {
  return platformId === "xiaohongshu" ? "plain_text" : "markdown";
}
