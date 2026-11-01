import { Hono } from "hono";
import { z } from "zod";
import type { Env } from "../env";
import {
  registrationsEnabled,
  saveRegistrationsEnabled,
} from "../auth/registration";
import { answerTelegram } from "../lib/telegram";
import { timingSafeEqual } from "../lib/token";
import { getDb } from "../lib/db";
import { issueOwnerEnrollment } from "../auth/owner-login";
import { AuthFlowError } from "../auth/errors";
import { normalizePhone } from "../lib/phone";

const updateSchema = z.object({
  update_id: z.number().int().nonnegative().safe(),
  message: z
    .object({
      from: z.object({ id: z.number().int() }),
      chat: z.object({ id: z.number().int(), type: z.string() }),
      date: z.number().int().nonnegative().safe(),
      text: z.string().max(4096).optional(),
    })
    .optional(),
});

export const telegramRoute = new Hono<{ Bindings: Env }>();

telegramRoute.post("/webhook", async (c) => {
  const secret = c.env.TELEGRAM_WEBHOOK_SECRET;
  const token = c.env.TELEGRAM_BOT_TOKEN;
  const adminId = c.env.TELEGRAM_ADMIN_ID;
  if (
    !secret ||
    !token ||
    !adminId ||
    !timingSafeEqual(
      c.req.header("X-Telegram-Bot-Api-Secret-Token") ?? "",
      secret,
    )
  )
    return c.json({ error: "unauthorized" }, 401);

  const parsed = updateSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || !parsed.data.message?.text)
    return c.json({ ok: true });
  const { from, chat, text } = parsed.data.message;
  const match =
    /^\/(start|status|registrations_on|registrations_off|setup|recover)(?:@[A-Za-z0-9_]{1,64})?(?:\s+([+()\d\s.-]{10,24}))?$/.exec(
      text.trim(),
    );
  const command = match?.[1];
  if (!command) return c.json({ ok: true });

  try {
    // Silently ignore unauthorized senders or group chats to prevent bot spam
    if (
      chat.type !== "private" ||
      String(from.id) !== adminId ||
      String(chat.id) !== adminId
    ) {
      return c.json({ ok: true });
    }

    if (command === "start") {
      await answerTelegram(
        token,
        chat.id,
        "Kataria Syntex\n\n/setup MOBILE - Set up the original Super Admin\n/recover - Replace a lost Super Admin authenticator\n/status - Check registration status\n/registrations_on - Allow requests to create an account\n/registrations_off - Close public account requests\n\nStaff sign-in always needs Super Admin approval.",
      );
      return c.json({ ok: true });
    }

    if (command === "setup" || command === "recover") {
      const phone = match?.[2] ? normalizePhone(match[2]) : undefined;
      if (command === "setup" && !phone) {
        await answerTelegram(
          token,
          chat.id,
          "Use /setup followed by the mobile number of the original account. This never selects an account by creation order.",
        );
        return c.json({ ok: true });
      }
      try {
        const grant = await issueOwnerEnrollment(
          getDb(c.env),
          phone ?? undefined,
          command === "recover",
          { updateId: parsed.data.update_id, sentAt: parsed.data.message.date },
        );
        if (!grant) return c.json({ ok: true });
        await answerTelegram(
          token,
          chat.id,
          `Kataria Syntex Super Admin ${grant.recovery ? "recovery" : "setup"}\nCode: ${grant.code}\nExpires in 5 minutes. Open Super Admin setup in the app and enter this code with the owner's mobile number. Never give this code to staff. Your existing authenticator remains usable until replacement is confirmed.`,
        );
      } catch (error) {
        if (!(error instanceof AuthFlowError)) throw error;
        await answerTelegram(
          token,
          chat.id,
          "Could not begin Super Admin setup. Use the existing account's mobile number for initial setup, or /recover if its authenticator is already configured. No account or authentication method was replaced.",
        );
      }
      return c.json({ ok: true });
    }

    if (command === "status") {
      const enabled = await registrationsEnabled(getDb(c.env));
      await answerTelegram(
        token,
        chat.id,
        `Public account requests are ${enabled ? "open" : "closed"}. Staff sign-in always needs Super Admin approval.`,
      );
      return c.json({ ok: true });
    }

    const enabled = command === "registrations_on";
    try {
      await saveRegistrationsEnabled(getDb(c.env), enabled);
    } catch {
      console.error("telegram_registration_save_failed");
      await answerTelegram(
        token,
        chat.id,
        "Could not save the registration setting. The previous setting remains in effect.",
      );
      return c.json({ ok: true });
    }
    await answerTelegram(
      token,
      chat.id,
      `Public account requests are ${enabled ? "open" : "closed"}. This does not grant sign-in or business access.`,
    );
  } catch {
    console.error("telegram_webhook_reply_failed");
    return c.json({ error: "telegram_delivery_failed" }, 502);
  }
  return c.json({ ok: true });
});
