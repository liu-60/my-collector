import type { PromptCompositionModule } from "./prompt-composition";
import type { PersonaId } from "./personas";
import type { PlatformId } from "./platforms";
import type { PromptRecipeKey } from "./prompt-studio";

type BotPlatformBinding = {
  platforms: PlatformId[];
};

export function platformsForBot(bot: BotPlatformBinding): PlatformId[] {
  return [...bot.platforms];
}

// Kept browser-safe: client components must not import the server Prompt Studio module.
export function promptRecipeKey(personaId: PersonaId, platformId: PlatformId): PromptRecipeKey {
  return `${personaId}:${platformId}`;
}

export function previewModuleLabels(composition: { modules: Pick<PromptCompositionModule, "kind" | "label">[] }): string[] {
  return composition.modules.map((module) => module.label);
}
