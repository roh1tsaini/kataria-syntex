import { Hono } from "hono";
import type { Env } from "../env";
import { telegramUpdateSchema } from "../auth/telegram-input";
import { handleTelegramPrivateUpdate } from "../auth/telegram-owner";

export const telegramRoute = new Hono<{ Bindings: Env }>();

telegramRoute.post("/webhook", async (c) => {
  if (!c.env.TELEGRAM_BOT_TOKEN || !c.env.TELEGRAM_ADMIN_ID)
    return c.json({ error: "unauthorized" }, 401);
  const update = telegramUpdateSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!update.success) return c.json({ ok: true });
  const chatType =
    update.data.message?.chat.type ??
    update.data.callback_query?.message?.chat.type;
  // The configured group chat is sign-in code and alert delivery only:
  // incoming group updates grant no command authority and are never processed.
  // Every command runs in the sender's own private chat.
  if (chatType === "private")
    await handleTelegramPrivateUpdate(
      c.env,
      c.req.header("X-Telegram-Bot-Api-Secret-Token") ?? "",
      update.data,
    );
  // Confirmed mutations carry their own durable single-use proof. Telegram delivery
  // failure never asks the provider to replay a completed business change.
  return c.json({ ok: true });
});
