import type { PrintDesk } from "./print/print-desk";

/**
 * Bindings available on every request (Worker `env`).
 * Secrets (such as DATABASE_URL) arrive via .dev.vars locally and
 * `wrangler secret put` in production, never through wrangler.jsonc.
 */
export type Env = {
  /** TiDB MySQL connection URL; private Worker secret, never a renderer var. */
  DATABASE_URL: string;
  /** Static assets of this Worker deployment. */
  ASSETS: Fetcher;
  /** Release bucket: installers, APK and update manifests (see /releases). */
  RELEASES: R2Bucket;
  /**
   * The developer's personal Telegram user id (private chat, positive digits).
   * The developer's codes go only here, other codes fall back here while no
   * group is set, and bot commands run from this private chat.
   */
  TELEGRAM_ADMIN_ID?: string;
  /**
   * The trusted private group (negative id). It receives staff and admin codes
   * and alerts, and everyone in it has the developer's Telegram control except
   * over the developer's own account.
   */
  TELEGRAM_GROUP_ID?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  /**
   * Canonical base64url 32-byte key; signs HMAC login admission tickets and,
   * through a separate derived key, hashes created sign-in codes.
   * Kept outside TiDB and never sent to clients.
   */
  TOTP_ENCRYPTION_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  DIAGNOSTICS_DB?: D1Database;
  /** Live lines to the PCs that print for other devices (print/print-desk.ts). */
  PRINT_DESK?: DurableObjectNamespace<PrintDesk>;
};
