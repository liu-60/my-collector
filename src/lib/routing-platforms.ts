import { orderPublishPlatforms, type PlatformId } from "./platforms";
import { telegramBotRoutingSchema } from "./telegram-bots";

export function resolveRoutingPublishPlatforms(input: unknown): PlatformId[] {
  const routing = telegramBotRoutingSchema.parse(input);
  return orderPublishPlatforms(routing.bots.flatMap((bot) => bot.platforms));
}
