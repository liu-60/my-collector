import { createCollectorItem, telegramCollectorItemId } from "./items";
import { extractUrls } from "./links";
import type { TelegramBotBinding } from "./telegram-bots";
import type { CollectorItem } from "./types";

export type TelegramBotIdentity = {
  id: number;
  username?: string;
};

export type TelegramUpdate = {
  update_id: number;
  message?: {
    message_id: number;
    text?: string;
    chat: { id: number };
  };
};

export type TelegramUpdateDependencies = {
  isProcessed: (key: string, updateId: string) => Promise<boolean>;
  markProcessed: (key: string, updateId: string) => Promise<void>;
  saveItems: (items: CollectorItem[]) => Promise<CollectorItem[]>;
  reply: (chatId: number, text: string) => Promise<void>;
  triggerAutomationDrain: () => void | Promise<void>;
  onItemsSaved?: (items: CollectorItem[]) => Promise<void>;
};

export function botOffsetKey(botId: number) {
  return `collector:telegram:bot:${requiredBotId(botId)}:last-update-id`;
}

export function botProcessedKey(botId: number) {
  return `collector:telegram:bot:${requiredBotId(botId)}:processed-updates`;
}

export function createAutomationDrainTrigger(
  drain: () => Promise<boolean | void>,
  onError: (error: unknown) => void = () => undefined,
  retryDelayMs = 500,
) {
  let active: Promise<void> | null = null;
  let requested = false;

  const trigger = (() => {
    requested = true;
    if (active) return;
    active = (async () => {
      while (requested) {
        requested = false;
        try {
          const completed = await drain();
          if (completed === false) {
            requested = true;
            await sleep(retryDelayMs);
          }
        } catch (error) {
          onError(error);
        }
      }
    })().finally(() => {
      active = null;
      if (requested) trigger();
    });
  }) as (() => void) & { waitForIdle: () => Promise<void> };

  trigger.waitForIdle = async () => {
    while (active) await active;
  };
  return trigger;
}

export async function processTelegramUpdate(
  binding: TelegramBotBinding,
  identity: TelegramBotIdentity,
  update: TelegramUpdate,
  dependencies: TelegramUpdateDependencies,
) {
  const updateId = String(update.update_id);
  const processedKey = botProcessedKey(identity.id);
  if (await dependencies.isProcessed(processedKey, updateId)) {
    return { duplicate: true, savedCount: 0 };
  }

  const message = update.message;
  if (!message?.text) {
    await dependencies.markProcessed(processedKey, updateId);
    return { duplicate: false, savedCount: 0 };
  }

  if (!binding.allowedChatIds.includes(message.chat.id)) {
    await dependencies.markProcessed(processedKey, updateId);
    return { duplicate: false, savedCount: 0, unauthorized: true };
  }

  const urls = extractUrls(message.text);
  if (urls.length === 0) {
    await dependencies.markProcessed(processedKey, updateId);
    await dependencies.reply(message.chat.id, "No link detected. Send a message that contains a URL.");
    return { duplicate: false, savedCount: 0 };
  }

  const items = urls.map((url, urlIndex) => createCollectorItem({
    id: telegramCollectorItemId(identity.id, update.update_id, urlIndex),
    url,
    telegramMessageId: message.message_id,
    telegramChatId: message.chat.id,
    telegramBotKey: binding.key,
    telegramBotId: identity.id,
    telegramBotUsername: identity.username || "",
    telegramUpdateId: update.update_id,
    targetPublishPlatforms: [...binding.platforms],
    personaId: binding.personaId,
  }));
  const savedItems = await dependencies.saveItems(items);
  await dependencies.onItemsSaved?.(savedItems);
  await dependencies.markProcessed(processedKey, updateId);
  await dependencies.triggerAutomationDrain();
  await dependencies.reply(message.chat.id, `Received ${savedItems.length} link(s).`);
  return { duplicate: false, savedCount: savedItems.length };
}

function requiredBotId(botId: number) {
  if (!Number.isSafeInteger(botId) || botId <= 0) {
    throw new Error(`Invalid Telegram bot id: ${botId}`);
  }
  return botId;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
