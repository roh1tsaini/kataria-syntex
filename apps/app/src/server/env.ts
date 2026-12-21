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
   * Configured owner and Telegram bot admin's personal Telegram user id
   * (private chat, positive digits). Owner sign-in and setup codes go only
   * here, other users' codes fall back here when no group is set, and
   * private-chat commands are authorized only from this id.
   */
  TELEGRAM_ADMIN_ID?: string;
  /**
   * Private group (negative id) for non-owner sign-in codes only; owner codes
   * never go here. The group grants no command authority.
   */
  TELEGRAM_GROUP_ID?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  /**
   * Canonical base64url 32-byte key; signs HMAC login admission tickets.
   * Kept outside TiDB and never sent to clients.
   */
  TOTP_ENCRYPTION_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  DIAGNOSTICS_DB?: D1Database;
  /** Enable physical retention cleanup only during an authorized rollout. */
  HISTORY_PURGE_ENABLED?: string;
};
