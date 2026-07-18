import { readFile } from "node:fs/promises";
import { z } from "zod";
import { personaIdSchema, type PersonaId } from "./personas";
import { platformIdSchema, type PlatformId } from "./platforms";
import { readProjectJsonFile, writeProjectJsonFile } from "./project-file-store";

type TelegramEnvironment = Record<string, string | undefined>;
type ReadSecrets = (filePath: string) => Promise<unknown> | unknown;

export const telegramBotBindingSchema = z.object({
  key: z.string().regex(/^[a-z0-9-]+$/),
  tokenEnv: z.string().regex(/^TELEGRAM_[A-Z0-9_]*TOKEN$/),
  expectedBotId: z.number().int().positive().optional(),
  allowedChatIds: z.array(z.number().int()).min(1, "must contain at least one allowed chat id"),
  personaId: personaIdSchema,
  platforms: z.array(platformIdSchema).min(1, "must contain at least one platform"),
}).strict().superRefine((binding, context) => {
  const duplicate = binding.platforms.find((platform, index) => binding.platforms.indexOf(platform) !== index);
  if (duplicate) {
    context.addIssue({
      code: "custom",
      path: ["platforms"],
      message: `duplicate platform "${duplicate}"`,
    });
  }
  const duplicateChatId = binding.allowedChatIds.find((chatId, index) => binding.allowedChatIds.indexOf(chatId) !== index);
  if (duplicateChatId !== undefined) {
    context.addIssue({
      code: "custom",
      path: ["allowedChatIds"],
      message: `duplicate chat id "${duplicateChatId}"`,
    });
  }
});

export type TelegramBotBindingConfig = z.infer<typeof telegramBotBindingSchema>;

const telegramBotRoutingEntrySchema = z.object({
  key: z.string().regex(/^[a-z0-9-]+$/),
  personaId: personaIdSchema,
  platforms: z.array(platformIdSchema).min(1, "must contain at least one platform"),
}).strict().superRefine((routing, context) => {
  const duplicate = routing.platforms.find((platform, index) => routing.platforms.indexOf(platform) !== index);
  if (duplicate) {
    context.addIssue({
      code: "custom",
      path: ["platforms"],
      message: `duplicate platform "${duplicate}"`,
    });
  }
});

export const telegramBotRoutingSchema = z.object({
  schemaVersion: z.literal(1),
  bots: z.array(telegramBotRoutingEntrySchema).min(1, "must contain at least one bot"),
}).strict().superRefine((routing, context) => {
  const duplicate = routing.bots.find((bot, index) => routing.bots.findIndex((candidate) => candidate.key === bot.key) !== index);
  if (duplicate) {
    context.addIssue({
      code: "custom",
      path: ["bots"],
      message: `duplicate bot key "${duplicate.key}"`,
    });
  }
});

export type TelegramBotRouting = z.infer<typeof telegramBotRoutingSchema>;
export type TelegramBotRoutingStore = {
  read: () => Promise<unknown | null>;
  write: (routing: TelegramBotRouting) => Promise<void>;
};

const telegramBotRoutingUpdateSchema = z.object({
  bots: z.array(z.object({
    key: z.string().regex(/^[a-z0-9-]+$/),
    platforms: z.array(platformIdSchema).min(1, "must contain at least one platform"),
  }).strict().superRefine((bot, context) => {
    const duplicate = bot.platforms.find((platform, index) => bot.platforms.indexOf(platform) !== index);
    if (duplicate) {
      context.addIssue({ code: "custom", path: ["platforms"], message: `duplicate platform "${duplicate}"` });
    }
  })).min(1, "must contain at least one bot"),
}).strict().superRefine((input, context) => {
  const duplicate = input.bots.find((bot, index) => input.bots.findIndex((candidate) => candidate.key === bot.key) !== index);
  if (duplicate) {
    context.addIssue({ code: "custom", path: ["bots"], message: `duplicate bot key "${duplicate.key}"` });
  }
});

export type TelegramBotBinding = TelegramBotBindingConfig & {
  token: string;
};

export type PublicTelegramBotBinding = {
  key: string;
  expectedBotId: number | undefined;
  personaId: PersonaId;
  platforms: PlatformId[];
};

const telegramBotBindingsSchema = z.array(telegramBotBindingSchema).min(1, "must contain at least one bot");
let loadedBindingsByKey = new Map<string, TelegramBotBinding>();
const projectRoutingStore: TelegramBotRoutingStore = {
  read: () => readProjectJsonFile("telegram-bot-routing.json"),
  write: (routing) => writeProjectJsonFile("telegram-bot-routing.json", routing),
};

export async function loadTelegramBotBindings(
  env: TelegramEnvironment = process.env,
  readSecrets: ReadSecrets = readSecretsFile,
  routingStore: TelegramBotRoutingStore | undefined = env === process.env ? projectRoutingStore : undefined,
): Promise<TelegramBotBinding[]> {
  const configuredBindings = env.TELEGRAM_BOTS_CONFIG?.trim()
    ? parseConfiguredBindings(env.TELEGRAM_BOTS_CONFIG)
    : [legacyBindingConfig(env)];

  rejectDuplicateKeys(configuredBindings);
  const routedBindings = routingStore
    ? applyTelegramBotRouting(configuredBindings, await loadOrCreateTelegramBotRouting(configuredBindings, routingStore))
    : configuredBindings;

  const missingTokenEnvs = routedBindings
    .map(({ tokenEnv }) => tokenEnv)
    .filter((tokenEnv) => !env[tokenEnv]?.trim());
  const secrets = missingTokenEnvs.length
    ? await loadSecrets(env.TELEGRAM_BOT_SECRETS_FILE, readSecrets)
    : {};

  const bindings = routedBindings.map((binding) => {
    const token = env[binding.tokenEnv]?.trim() || secrets[binding.tokenEnv]?.trim();
    if (!token) {
      throw new Error(`Missing token for Telegram bot "${binding.key}" from ${binding.tokenEnv}.`);
    }
    return { ...binding, token };
  });
  rejectDuplicateTokens(bindings);

  loadedBindingsByKey = new Map(bindings.map((binding) => [binding.key, binding]));
  return bindings;
}

export function createTelegramBotRouting(bindings: TelegramBotBindingConfig[]): TelegramBotRouting {
  return {
    schemaVersion: 1,
    bots: bindings.map(({ key, personaId, platforms }) => ({ key, personaId, platforms: [...platforms] })),
  };
}

export function applyTelegramBotRouting(
  bindings: TelegramBotBindingConfig[],
  input: unknown,
): TelegramBotBindingConfig[] {
  const routing = telegramBotRoutingSchema.parse(input);
  const routingByKey = new Map(routing.bots.map((bot) => [bot.key, bot]));
  const configuredKeys = new Set(bindings.map((binding) => binding.key));

  for (const key of configuredKeys) {
    if (!routingByKey.has(key)) {
      throw new Error(`Project Telegram routing is missing bot "${key}".`);
    }
  }
  for (const key of routingByKey.keys()) {
    if (!configuredKeys.has(key)) {
      throw new Error(`Project Telegram routing contains unknown bot "${key}".`);
    }
  }

  return bindings.map((binding) => {
    const route = routingByKey.get(binding.key)!;
    return { ...binding, personaId: route.personaId, platforms: [...route.platforms] };
  });
}

export async function updateTelegramBotRouting(input: unknown): Promise<TelegramBotBinding[]> {
  const updates = telegramBotRoutingUpdateSchema.parse(input);
  const bindings = await loadTelegramBotBindings();
  const updatesByKey = new Map(updates.bots.map((bot) => [bot.key, bot]));
  const bindingKeys = new Set(bindings.map((binding) => binding.key));

  for (const key of bindingKeys) {
    if (!updatesByKey.has(key)) {
      throw new Error(`Project Telegram routing update is missing bot "${key}".`);
    }
  }
  for (const key of updatesByKey.keys()) {
    if (!bindingKeys.has(key)) {
      throw new Error(`Project Telegram routing update contains unknown bot "${key}".`);
    }
  }

  const routing: TelegramBotRouting = {
    schemaVersion: 1,
    bots: bindings.map((binding) => ({
      key: binding.key,
      personaId: binding.personaId,
      platforms: [...updatesByKey.get(binding.key)!.platforms],
    })),
  };
  await projectRoutingStore.write(routing);

  const updated = applyTelegramBotRouting(
    bindings.map(({ token: _token, ...binding }) => binding),
    routing,
  ).map((binding) => ({ ...binding, token: bindings.find((current) => current.key === binding.key)!.token }));
  loadedBindingsByKey = new Map(updated.map((binding) => [binding.key, binding]));
  return updated;
}

export function getTelegramBotBinding(key: string): TelegramBotBinding {
  const binding = loadedBindingsByKey.get(key);
  if (!binding) {
    throw new Error(`Unknown Telegram bot key "${key}".`);
  }
  return binding;
}

export async function resolveTelegramBotBinding(key: string, refresh = false): Promise<TelegramBotBinding> {
  if (refresh || loadedBindingsByKey.size === 0) {
    await loadTelegramBotBindings();
  }
  return getTelegramBotBinding(key);
}

export function publicTelegramBotBinding(binding: TelegramBotBinding): PublicTelegramBotBinding {
  return {
    key: binding.key,
    expectedBotId: binding.expectedBotId,
    personaId: binding.personaId,
    platforms: [...binding.platforms],
  };
}

export function validateTelegramBotIdentities(
  bindings: TelegramBotBinding[],
  identities: Array<{ id: number; username?: string }>,
) {
  if (bindings.length !== identities.length) {
    throw new Error(`Telegram identity preflight expected ${bindings.length} identities, received ${identities.length}.`);
  }

  const seen = new Map<number, string>();
  return bindings.map((binding, index) => {
    const identity = identities[index];
    if (!Number.isSafeInteger(identity?.id) || identity.id <= 0) {
      throw new Error(`Telegram bot "${binding.key}" returned an invalid actual bot id.`);
    }
    const previousKey = seen.get(identity.id);
    if (previousKey) {
      throw new Error(`Telegram bot bindings "${previousKey}" and "${binding.key}" resolved to the same actual Telegram bot id ${identity.id}.`);
    }
    if (binding.expectedBotId && binding.expectedBotId !== identity.id) {
      throw new Error(`Telegram bot "${binding.key}" expected bot id ${binding.expectedBotId}, received ${identity.id}.`);
    }
    seen.set(identity.id, binding.key);
    return identity;
  });
}

function parseConfiguredBindings(rawConfig: string): TelegramBotBindingConfig[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawConfig);
  } catch {
    throw new Error("Invalid TELEGRAM_BOTS_CONFIG: expected a JSON array.");
  }

  const result = telegramBotBindingsSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Invalid TELEGRAM_BOTS_CONFIG: ${formatIssues(result.error.issues)}`);
  }
  return result.data;
}

async function loadOrCreateTelegramBotRouting(
  bindings: TelegramBotBindingConfig[],
  routingStore: TelegramBotRoutingStore,
): Promise<TelegramBotRouting> {
  const saved = await routingStore.read();
  const routing = saved === null
    ? createTelegramBotRouting(bindings)
    : reconcileTelegramBotRouting(bindings, telegramBotRoutingSchema.parse(saved));
  if (saved === null || JSON.stringify(routing) !== JSON.stringify(saved)) {
    await routingStore.write(routing);
  }
  return routing;
}

function reconcileTelegramBotRouting(
  bindings: TelegramBotBindingConfig[],
  saved: TelegramBotRouting,
): TelegramBotRouting {
  const savedByKey = new Map(saved.bots.map((bot) => [bot.key, bot]));
  return {
    schemaVersion: 1,
    bots: bindings.map((binding) => {
      const route = savedByKey.get(binding.key);
      return route
        ? { key: route.key, personaId: route.personaId, platforms: [...route.platforms] }
        : { key: binding.key, personaId: binding.personaId, platforms: [...binding.platforms] };
    }),
  };
}

function legacyBindingConfig(env: TelegramEnvironment): TelegramBotBindingConfig {
  const platforms = parseLegacyPlatforms(env.PUBLISH_PLATFORMS || env.PUBLISH_PLATFORM);
  return telegramBotBindingSchema.parse({
    key: "default",
    tokenEnv: "TELEGRAM_BOT_TOKEN",
    expectedBotId: parseOptionalPositiveInteger(env.TELEGRAM_EXPECTED_BOT_ID, "TELEGRAM_EXPECTED_BOT_ID"),
    allowedChatIds: parseAllowedChatIds(env.TELEGRAM_ALLOWED_CHAT_IDS),
    personaId: "ai-developer",
    platforms,
  });
}

function parseAllowedChatIds(raw: string | undefined) {
  if (!raw?.trim()) {
    throw new Error("TELEGRAM_ALLOWED_CHAT_IDS must contain at least one chat id.");
  }
  const values = raw.split(",").map((value) => Number(value.trim()));
  if (values.some((value) => !Number.isSafeInteger(value))) {
    throw new Error("TELEGRAM_ALLOWED_CHAT_IDS must contain comma-separated integer chat ids.");
  }
  return values;
}

function parseOptionalPositiveInteger(raw: string | undefined, name: string) {
  if (!raw?.trim()) return undefined;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return value;
}

function parseLegacyPlatforms(rawPlatforms?: string): PlatformId[] {
  const values = rawPlatforms?.split(",").map((value) => value.trim()).filter(Boolean)
    || ["wechat", "toutiao", "baijiahao"];
  const result = z.array(platformIdSchema).min(1, "must contain at least one platform").safeParse(values);
  if (!result.success) {
    throw new Error(`Invalid legacy publish platforms: ${formatIssues(result.error.issues)}`);
  }

  const duplicate = result.data.find((platform, index) => result.data.indexOf(platform) !== index);
  if (duplicate) {
    throw new Error(`Invalid legacy publish platforms: duplicate platform "${duplicate}".`);
  }
  return result.data;
}

function rejectDuplicateKeys(bindings: TelegramBotBindingConfig[]) {
  const seen = new Set<string>();
  for (const binding of bindings) {
    if (seen.has(binding.key)) {
      throw new Error(`Duplicate Telegram bot key "${binding.key}".`);
    }
    seen.add(binding.key);
  }
}

function rejectDuplicateTokens(bindings: TelegramBotBinding[]) {
  const seen = new Map<string, string>();
  for (const binding of bindings) {
    const previousKey = seen.get(binding.token);
    if (previousKey) {
      throw new Error(`Duplicate Telegram bot token resolved for "${previousKey}" and "${binding.key}".`);
    }
    seen.set(binding.token, binding.key);
  }
}

async function loadSecrets(filePath: string | undefined, readSecrets: ReadSecrets) {
  if (!filePath?.trim()) return {};

  let rawSecrets: unknown;
  try {
    rawSecrets = await readSecrets(filePath);
  } catch {
    throw new Error(`Unable to read Telegram bot secrets file "${filePath}".`);
  }

  if (typeof rawSecrets === "string") {
    try {
      rawSecrets = JSON.parse(rawSecrets);
    } catch {
      throw new Error(`Invalid Telegram bot secrets file "${filePath}": expected a JSON object.`);
    }
  }

  const result = z.record(z.string(), z.string()).safeParse(rawSecrets);
  if (!result.success) {
    throw new Error(`Invalid Telegram bot secrets file "${filePath}": expected token names mapped to strings.`);
  }
  return result.data;
}

async function readSecretsFile(filePath: string) {
  return readFile(filePath, "utf8");
}

function formatIssues(issues: z.core.$ZodIssue[]) {
  return issues
    .map((issue) => `${issue.path.length ? issue.path.join(".") : "config"}: ${issue.message}`)
    .join("; ");
}
