import { noticeContent } from "../../auth/telegram-messages";
import type { Env } from "../../env";
import {
  sendDeveloperMessage,
  sendGroupMessage,
  telegramGroupId,
} from "../telegram";
import type { Notice } from "./index";

/**
 * Anything about the developer goes only to the developer's private chat, also
 * when that fails. Everyone else's goes to the trusted group, or to the private
 * chat while no group is set.
 */
export function deliverByTelegram(env: Env, notice: Notice): Promise<boolean> {
  const { message, keyboard } = noticeContent(notice);
  return notice.person.role !== "developer" && telegramGroupId(env)
    ? sendGroupMessage(env, message, keyboard)
    : sendDeveloperMessage(env, message, keyboard);
}
