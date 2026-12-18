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
   * Owner's personal Telegram user id (private chat, positive digits). Owner
   * sign-in codes and owner step-up proof codes are delivered only here,
   * never to the group and never to allowlisted admins.
   */
  TELEGRAM_ADMIN_ID?: string;
  /**
   * Private group (negative id) for staff sign-in codes only; owner codes
   * never go here. Command authority remains a separate user id.
   */
  TELEGRAM_GROUP_ID?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  /**
   * Canonical base64url 32-byte key; signs HMAC admission tickets and
   * encrypts legacy owner authenticator secrets. Kept outside TiDB and never
   * sent to clients. The binding name is retained for a zero-migration
   * rollout; it is not an authenticator-only secret anymore.
   */
  TOTP_ENCRYPTION_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  DIAGNOSTICS_DB?: D1Database;
  STATUS_PROBE_TOKEN?: string;
  /** Enable physical retention cleanup only during an authorized rollout. */
  HISTORY_PURGE_ENABLED?: string;
};
