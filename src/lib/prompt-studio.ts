import { z } from "zod";
import { loadPlatformContentSkills } from "./content-skills";
import { PERSONA_DEFINITIONS, personaIdSchema, type PersonaDefinition, type PersonaId } from "./personas";
import {
  DEFAULT_PLATFORM_PROMPTS,
  hydratePlatformPromptLibrary,
  type PlatformPromptSet,
} from "./prompt";
import { platformIdSchema, type PlatformId } from "./platforms";
import { readProjectJsonFile, writeProjectJsonFile } from "./project-file-store";
import { getRedisClient } from "./redis";
import { normalizeLegacyMojibake } from "./text-encoding";
import {
  publicTelegramBotBinding,
  type PublicTelegramBotBinding,
  type TelegramBotBinding,
} from "./telegram-bots";

const PROMPT_STUDIO_LIBRARY_KEY = "collector:prompt-studio-library:v1";
const PLATFORM_PROMPT_LIBRARY_KEY = "collector:platform-prompt-library:v1";

export const skillIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const promptRecipeSchema = z.object({
  skillIds: z.array(skillIdSchema).default([]).superRefine((skillIds, context) => {
    const duplicate = skillIds.find((skillId, index) => skillIds.indexOf(skillId) !== index);
    if (duplicate) {
      context.addIssue({
        code: "custom",
        message: `duplicate Skill id "${duplicate}"`,
      });
    }
  }),
  instruction: z.string().max(2_000).default(""),
}).strict();

const promptStudioPlatformSchema = z.object({
  article_main: z.string(),
  article_format: z.string(),
  article_repair: z.string(),
  polishLevel: z.number().finite().min(0).max(1),
}).strict();

const personaDefinitionSchema = z.object({
  id: personaIdSchema,
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
}).strict();

export type PromptRecipe = z.infer<typeof promptRecipeSchema>;
export type PromptStudioPlatform = Omit<PlatformPromptSet, "skillIds">;
export type PromptRecipeKey = `${PersonaId}:${PlatformId}`;
export type PromptStudioLibrary = {
  schemaVersion: 1;
  personas: Record<PersonaId, PersonaDefinition>;
  platforms: Record<PlatformId, PromptStudioPlatform>;
  recipes: Record<PromptRecipeKey, PromptRecipe>;
};

export type PromptStudioStore = {
  readProjectLibrary: () => Promise<unknown | null>;
  writeProjectLibrary: (library: PromptStudioLibrary) => Promise<void>;
  readLegacyStudioLibrary: () => Promise<unknown | null>;
  readLegacyPlatformLibrary: () => Promise<unknown | null>;
};

export const promptStudioLibrarySchema = z.object({
  schemaVersion: z.literal(1),
  personas: z.record(personaIdSchema, personaDefinitionSchema),
  platforms: z.record(platformIdSchema, promptStudioPlatformSchema),
  recipes: z.record(z.string(), promptRecipeSchema),
}).strict().superRefine((library, context) => {
  for (const [key, persona] of Object.entries(library.personas)) {
    if (persona.id !== key) {
      context.addIssue({
        code: "custom",
        path: ["personas", key, "id"],
        message: `persona id "${persona.id}" must match key "${key}"`,
      });
    }
  }

  for (const personaId of personaIdSchema.options) {
    for (const platformId of platformIdSchema.options) {
      const key = recipeKey(personaId, platformId);
      if (!Object.hasOwn(library.recipes, key)) {
        context.addIssue({ code: "custom", path: ["recipes", key], message: `missing recipe "${key}"` });
      }
    }
  }

  for (const key of Object.keys(library.recipes)) {
    const [personaId, platformId, extra] = key.split(":");
    if (extra || !personaIdSchema.safeParse(personaId).success || !platformIdSchema.safeParse(platformId).success) {
      context.addIssue({ code: "custom", path: ["recipes", key], message: `invalid recipe key "${key}"` });
    }
  }
});

const projectPromptStudioStore: PromptStudioStore = {
  readProjectLibrary: () => readProjectJsonFile("prompt-studio.json"),
  writeProjectLibrary: (library) => writeProjectJsonFile("prompt-studio.json", library),
  readLegacyStudioLibrary: () => readLegacyRedisJson(PROMPT_STUDIO_LIBRARY_KEY),
  readLegacyPlatformLibrary: () => readLegacyRedisJson(PLATFORM_PROMPT_LIBRARY_KEY),
};

export function recipeKey(personaId: PersonaId, platformId: PlatformId): PromptRecipeKey {
  return `${personaId}:${platformId}`;
}

export function createDefaultPromptStudioLibrary(): PromptStudioLibrary {
  return normalizePromptStudioLibrary({
    schemaVersion: 1,
    personas: structuredClone(PERSONA_DEFINITIONS),
    platforms: stripSkillIds(DEFAULT_PLATFORM_PROMPTS),
    recipes: Object.fromEntries(personaIdSchema.options.flatMap((personaId) =>
      platformIdSchema.options.map((platformId) => [recipeKey(personaId, platformId), {
        skillIds: [...DEFAULT_PLATFORM_PROMPTS[platformId].skillIds],
        instruction: "",
      }]),
    )) as PromptStudioLibrary["recipes"],
  });
}

export async function getPromptStudioLibrary(store: PromptStudioStore = projectPromptStudioStore): Promise<PromptStudioLibrary> {
  const saved = await store.readProjectLibrary();
  if (saved !== null) {
    const library = parsePromptStudioLibrary(saved);
    const normalized = normalizePromptStudioLibrary(library);
    if (JSON.stringify(normalized) !== JSON.stringify(library)) {
      await store.writeProjectLibrary(normalized);
    }
    return normalized;
  }

  const legacyStudio = await store.readLegacyStudioLibrary();
  const legacyPlatform = legacyStudio === null ? await store.readLegacyPlatformLibrary() : null;
  const library = legacyStudio !== null
    ? normalizePromptStudioLibrary(parsePromptStudioLibrary(legacyStudio))
    : legacyPlatform !== null
      ? migratePlatformPromptLibrary(legacyPlatform)
      : createDefaultPromptStudioLibrary();
  await store.writeProjectLibrary(library);
  return library;
}

export async function setPromptStudioLibrary(
  input: unknown,
  store: PromptStudioStore = projectPromptStudioStore,
): Promise<PromptStudioLibrary> {
  const library = normalizePromptStudioLibrary(parsePromptStudioLibrary(input));
  for (const personaId of personaIdSchema.options) {
    for (const platform of platformIdSchema.options) {
      const recipe = library.recipes[recipeKey(personaId, platform)];
      await loadPlatformContentSkills({ platform, skillIds: recipe.skillIds });
    }
  }

  await store.writeProjectLibrary(library);
  return library;
}

export async function getPromptRecipe(
  personaId: PersonaId,
  platformId: PlatformId,
  store: PromptStudioStore = projectPromptStudioStore,
): Promise<PromptRecipe> {
  const library = await getPromptStudioLibrary(store);
  return structuredClone(library.recipes[recipeKey(personaIdSchema.parse(personaId), platformIdSchema.parse(platformId))]);
}

export function listPublicBotBindings(bindings: TelegramBotBinding[]): PublicTelegramBotBinding[] {
  return bindings.map(publicTelegramBotBinding);
}

function parsePromptStudioLibrary(input: unknown): PromptStudioLibrary {
  return promptStudioLibrarySchema.parse(input) as PromptStudioLibrary;
}

function migratePlatformPromptLibrary(input: unknown): PromptStudioLibrary {
  const legacy = hydratePlatformPromptLibrary(input);
  const library = createDefaultPromptStudioLibrary();

  library.platforms = stripSkillIds(legacy);
  for (const personaId of personaIdSchema.options) {
    for (const platformId of platformIdSchema.options) {
      library.recipes[recipeKey(personaId, platformId)].skillIds = [...legacy[platformId].skillIds];
    }
  }

  return normalizePromptStudioLibrary(library);
}

function normalizePromptStudioLibrary(library: PromptStudioLibrary): PromptStudioLibrary {
  return {
    ...library,
    personas: Object.fromEntries(personaIdSchema.options.map((id) => {
      const persona = library.personas[id];
      return [id, {
        ...persona,
        name: normalizeText(persona.name),
        description: normalizeText(persona.description),
        prompt: normalizeText(persona.prompt),
      }];
    })) as PromptStudioLibrary["personas"],
    platforms: Object.fromEntries(platformIdSchema.options.map((id) => {
      const platform = library.platforms[id];
      return [id, {
        ...platform,
        article_main: normalizeText(platform.article_main),
        article_format: normalizeText(platform.article_format),
        article_repair: normalizeText(platform.article_repair),
      }];
    })) as PromptStudioLibrary["platforms"],
    recipes: Object.fromEntries(Object.entries(library.recipes).map(([key, recipe]) => [key, {
      ...recipe,
      instruction: normalizeText(recipe.instruction),
    }])) as PromptStudioLibrary["recipes"],
  };
}

function normalizeText(value: string): string {
  return normalizeLegacyMojibake(value);
}

function stripSkillIds(library: Record<PlatformId, PlatformPromptSet>): Record<PlatformId, PromptStudioPlatform> {
  return Object.fromEntries(platformIdSchema.options.map((platformId) => {
    const { skillIds: _skillIds, ...prompt } = library[platformId];
    return [platformId, structuredClone(prompt)];
  })) as Record<PlatformId, PromptStudioPlatform>;
}

async function readLegacyRedisJson(key: string): Promise<unknown | null> {
  const redis = await getRedisClient();
  const value = await redis.get(key);
  return value ? JSON.parse(value) : null;
}
