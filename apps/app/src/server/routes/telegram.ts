import { Hono } from "hono";
import type { Env } from "../env";
import { telegramUpdateSchema } from "../auth/telegram-input";
import { handleTelegramUpdate } from "../auth/telegram-gateway";

export const telegramRoute = new Hono<{ Bindings: Env }>();

telegramRoute.post("/webhook", async (c) => {
  if (!c.env.TELEGRAM_BOT_TOKEN || !c.env.TELEGRAM_ADMIN_ID)
    return c.json({ error: "unauthorized" }, 401);
  const update = telegramUpdateSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!update.success) return c.json({ ok: true });
  // The gateway answers only the developer's private chat and the trusted group.
  await handleTelegramUpdate(
    c.env,
    c.req.header("X-Telegram-Bot-Api-Secret-Token") ?? "",
    update.data,
  );
  // Confirmed mutations carry their own durable single-use proof. Telegram delivery
  // failure never asks the provider to replay a completed business change.
  return c.json({ ok: true });
});
