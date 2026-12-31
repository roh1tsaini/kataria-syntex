/**
 * AI connections (spec.md, AI connections). A manager names one and hands out
 * its one-time code; the AI app that uses the code gets its own tokens, which
 * only open `/mcp`.
 */
import { and, asc, count, eq, isNull, or } from "drizzle-orm";
import { object, string } from "zod";
import {
  MAX_AI_CONNECTIONS,
  type AiCode,
  type AiConnection,
  type AiSignIn,
} from "@kataria-syntex/shared/ai-connections";
import { keyedCodeHash } from "../auth/admission";
import { businessTransaction } from "../auth/permissions";
import type { Actor, AiActor } from "../auth/session";
import { aiConnections, appSettings } from "../db/schema";
import { changedRows, type Database } from "../lib/db";
import {
  generateAiCode,
  generateId,
  generateToken,
  sha256Hex,
} from "../lib/token";
import {
  historyActor,
  recordHistory,
  type HistoryRecord,
} from "../modules/history";
import { readClientId, redirectMatches } from "./clients";
import { AI_SWITCH_KEY } from "./switch";

const CODE_MS = 24 * 3_600_000;
const GRANT_MS = 5 * 60_000;
const ACCESS_MS = 3_600_000;
/** An app that has not come back for this long signs in with a new code. */
const IDLE_MS = 90 * 86_400_000;
/** An answer lost on the way is asked for again; later reuse means theft. */
const RETRY_MS = 5 * 60_000;
const SEEN_MS = 5 * 60_000;

export class AiConnectionError extends Error {
  constructor(public code: "not_found" | "invalid_request" | "invalid_code") {
    super(code);
  }
}

const NO_TOKENS = {
  grantHash: null,
  grantData: null,
  clientHash: null,
  clientName: null,
  connectedAt: null,
  accessHash: null,
  accessExpiresAt: null,
  refreshHash: null,
  usedRefreshHash: null,
  refreshedAt: null,
};

const later = (ms: number, now = Date.now()) =>
  new Date(now + ms).toISOString();

// ── Managed in Settings ─────────────────────────────────────────────────────

export async function aiEnabled(db: Database): Promise<boolean> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, AI_SWITCH_KEY))
    .limit(1);
  return row?.value === "on";
}

export async function listAiConnections(db: Database): Promise<AiConnection[]> {
  const rows = await db
    .select({
      id: aiConnections.id,
      name: aiConnections.name,
      createdBy: aiConnections.createdBy,
      createdAt: aiConnections.createdAt,
      offAt: aiConnections.offAt,
      codeExpiresAt: aiConnections.codeExpiresAt,
      clientName: aiConnections.clientName,
      connectedAt: aiConnections.connectedAt,
      refreshedAt: aiConnections.refreshedAt,
      lastUsedAt: aiConnections.lastUsedAt,
    })
    .from(aiConnections)
    .orderBy(asc(aiConnections.createdAt), asc(aiConnections.id));
  const now = new Date();
  const idle = later(-IDLE_MS);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    on: row.offAt === null,
    state:
      row.connectedAt && (row.refreshedAt ?? row.connectedAt) > idle
        ? "connected"
        : row.codeExpiresAt && row.codeExpiresAt > now.toISOString()
          ? "waiting"
          : "expired",
    app: row.clientName,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
  }));
}

const entry = (
  action: HistoryRecord["action"],
  id: string,
  title: string,
  changes?: HistoryRecord["changes"],
): HistoryRecord => ({ area: "ai", action, entityId: id, title, changes });

const switched = (on: boolean): HistoryRecord["changes"] => [
  { field: "Access", before: on ? "Off" : "On", after: on ? "On" : "Off" },
];

export async function setAiEnabled(
  db: Database,
  auth: Actor,
  on: boolean,
): Promise<void> {
  await businessTransaction(db, auth, async (tx) => {
    const now = new Date().toISOString();
    const [row] = await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, AI_SWITCH_KEY))
      .limit(1)
      .for("update");
    if ((row?.value === "on") === on) return;
    const value = { value: on ? "on" : "off", updatedAt: now };
    if (row)
      await tx
        .update(appSettings)
        .set(value)
        .where(eq(appSettings.key, AI_SWITCH_KEY));
    else await tx.insert(appSettings).values({ key: AI_SWITCH_KEY, ...value });
    await recordHistory(tx, historyActor(auth), [
      entry("edited", AI_SWITCH_KEY, "AI connections", switched(on)),
    ]);
  });
}

/** Typed without its dashes, in any case. */
const codeHash = (secret: string | undefined, code: string) =>
  keyedCodeHash(
    secret,
    `ai-code:${code.toUpperCase().replace(/[^A-Z0-9]/g, "")}`,
  );

async function newCode(secret: string | undefined) {
  const code = generateAiCode();
  return {
    code,
    row: {
      codeHash: await codeHash(secret, code),
      codeExpiresAt: later(CODE_MS),
    },
  };
}

type Issued = Omit<AiCode, "address">;

export async function createAiConnection(
  db: Database,
  auth: Actor,
  secret: string | undefined,
  name: string,
): Promise<Issued> {
  const { code, row } = await newCode(secret);
  const id = generateId();
  await businessTransaction(db, auth, async (tx) => {
    const [held] = await tx.select({ total: count() }).from(aiConnections);
    if ((held?.total ?? 0) >= MAX_AI_CONNECTIONS)
      throw new AiConnectionError("invalid_request");
    await tx.insert(aiConnections).values({
      id,
      name,
      createdBy: auth.name,
      createdAt: new Date().toISOString(),
      ...row,
    });
    await recordHistory(tx, historyActor(auth), [
      entry("added", id, `AI connection ${name}`),
    ]);
  });
  return { id, name, code, expiresAt: row.codeExpiresAt };
}

/** A new code signs the connected app out at once. */
export async function renewAiCode(
  db: Database,
  auth: Actor,
  secret: string | undefined,
  id: string,
): Promise<Issued> {
  const { code, row } = await newCode(secret);
  return businessTransaction(db, auth, async (tx) => {
    const [held] = await tx
      .select({ name: aiConnections.name })
      .from(aiConnections)
      .where(eq(aiConnections.id, id))
      .limit(1)
      .for("update");
    if (!held) throw new AiConnectionError("not_found");
    await tx
      .update(aiConnections)
      .set({ ...NO_TOKENS, ...row })
      .where(eq(aiConnections.id, id));
    await recordHistory(tx, historyActor(auth), [
      entry("edited", id, `AI connection ${held.name}`, [
        { field: "Connection code", before: null, after: "New code" },
      ]),
    ]);
    return { id, name: held.name, code, expiresAt: row.codeExpiresAt };
  });
}

export async function setAiConnectionOn(
  db: Database,
  auth: Actor,
  id: string,
  on: boolean,
): Promise<void> {
  await businessTransaction(db, auth, async (tx) => {
    const [held] = await tx
      .select({ name: aiConnections.name, offAt: aiConnections.offAt })
      .from(aiConnections)
      .where(eq(aiConnections.id, id))
      .limit(1)
      .for("update");
    if (!held) throw new AiConnectionError("not_found");
    if ((held.offAt === null) === on) return;
    await tx
      .update(aiConnections)
      .set({ offAt: on ? null : new Date().toISOString() })
      .where(eq(aiConnections.id, id));
    await recordHistory(tx, historyActor(auth), [
      entry("edited", id, `AI connection ${held.name}`, switched(on)),
    ]);
  });
}

export async function removeAiConnection(
  db: Database,
  auth: Actor,
  id: string,
): Promise<void> {
  await businessTransaction(db, auth, async (tx) => {
    const [held] = await tx
      .select({ name: aiConnections.name })
      .from(aiConnections)
      .where(eq(aiConnections.id, id))
      .limit(1)
      .for("update");
    if (!held) throw new AiConnectionError("not_found");
    await tx.delete(aiConnections).where(eq(aiConnections.id, id));
    await recordHistory(tx, historyActor(auth), [
      entry("deleted", id, `AI connection ${held.name}`),
    ]);
  });
}

// ── The AI app signs in ─────────────────────────────────────────────────────

const grantSchema = object({
  client: string(),
  redirect: string(),
  challenge: string(),
  expires: string(),
});

/** Swaps the person's one-time code for the app's sign-in grant. */
export async function approveAiSignIn(
  db: Database,
  secret: string | undefined,
  request: AiSignIn,
  code: string,
  clientName: string,
): Promise<string> {
  const now = new Date().toISOString();
  const hash = await codeHash(secret, code);
  const [held] = await db
    .select({
      id: aiConnections.id,
      offAt: aiConnections.offAt,
      codeExpiresAt: aiConnections.codeExpiresAt,
    })
    .from(aiConnections)
    .where(eq(aiConnections.codeHash, hash))
    .limit(1);
  if (!held || held.offAt || !held.codeExpiresAt || held.codeExpiresAt <= now)
    throw new AiConnectionError("invalid_code");
  const grant = generateToken();
  const used = await db
    .update(aiConnections)
    .set({
      ...NO_TOKENS,
      codeHash: null,
      codeExpiresAt: null,
      grantHash: await sha256Hex(grant),
      grantData: JSON.stringify({
        client: await sha256Hex(request.client_id),
        redirect: request.redirect_uri,
        challenge: request.code_challenge,
        expires: later(GRANT_MS),
      }),
      clientName,
    })
    // The hash in the condition makes the code good for one use only.
    .where(
      and(eq(aiConnections.id, held.id), eq(aiConnections.codeHash, hash)),
    );
  if (changedRows(used) !== 1) throw new AiConnectionError("invalid_code");
  return grant;
}

export type TokenResult =
  | {
      access_token: string;
      token_type: "Bearer";
      expires_in: number;
      refresh_token: string;
      scope: string;
    }
  | { error: "invalid_grant" | "temporarily_unavailable" };

const REFUSED = { error: "invalid_grant" } as const;
const PAUSED = { error: "temporarily_unavailable" } as const;

async function freshTokens() {
  const access = generateToken();
  const refresh = generateToken();
  const now = Date.now();
  const [accessHash, refreshHash] = await Promise.all([
    sha256Hex(access),
    sha256Hex(refresh),
  ]);
  return {
    row: {
      accessHash,
      refreshHash,
      accessExpiresAt: later(ACCESS_MS, now),
      refreshedAt: new Date(now).toISOString(),
    },
    answer: {
      access_token: access,
      token_type: "Bearer" as const,
      expires_in: ACCESS_MS / 1000,
      refresh_token: refresh,
      scope: "masters",
    },
  };
}

async function s256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export async function redeemGrant(
  db: Database,
  input: { code: string; clientId: string; redirect: string; verifier: string },
): Promise<TokenResult> {
  const grantHash = await sha256Hex(input.code);
  const [held] = await db
    .select({ id: aiConnections.id, data: aiConnections.grantData })
    .from(aiConnections)
    .where(eq(aiConnections.grantHash, grantHash))
    .limit(1);
  if (!held?.data) return REFUSED;
  const grant = grantSchema.parse(JSON.parse(held.data));
  const clientHash = await sha256Hex(input.clientId);
  const good =
    grant.expires > new Date().toISOString() &&
    grant.client === clientHash &&
    grant.redirect === input.redirect &&
    /^[A-Za-z0-9._~-]{43,128}$/.test(input.verifier) &&
    grant.challenge === (await s256(input.verifier));
  const { row, answer } = await freshTokens();
  // Spent either way: a grant tried with the wrong proof is not tried twice.
  const spent = await db
    .update(aiConnections)
    .set(
      good
        ? {
            ...row,
            grantHash: null,
            grantData: null,
            clientHash,
            connectedAt: row.refreshedAt,
          }
        : NO_TOKENS,
    )
    .where(
      and(
        eq(aiConnections.id, held.id),
        eq(aiConnections.grantHash, grantHash),
      ),
    );
  return good && changedRows(spent) === 1 ? answer : REFUSED;
}

export async function refreshTokens(
  db: Database,
  input: { token: string; clientId: string },
): Promise<TokenResult> {
  const hash = await sha256Hex(input.token);
  const [held] = await db
    .select({
      id: aiConnections.id,
      offAt: aiConnections.offAt,
      clientHash: aiConnections.clientHash,
      refreshHash: aiConnections.refreshHash,
      refreshedAt: aiConnections.refreshedAt,
    })
    .from(aiConnections)
    .where(
      or(
        eq(aiConnections.refreshHash, hash),
        eq(aiConnections.usedRefreshHash, hash),
      ),
    )
    .limit(1);
  if (
    !held?.refreshedAt ||
    !held.refreshHash ||
    held.clientHash !== (await sha256Hex(input.clientId)) ||
    held.refreshedAt <= later(-IDLE_MS)
  )
    return REFUSED;
  // Paused, not ended: the app keeps its token for when it is on again.
  if (held.offAt || !(await aiEnabled(db))) return PAUSED;
  if (held.refreshHash !== hash && held.refreshedAt <= later(-RETRY_MS)) {
    // Someone holds an old copy. Neither side can be told apart, so both end.
    await db
      .update(aiConnections)
      .set(NO_TOKENS)
      .where(eq(aiConnections.id, held.id));
    return REFUSED;
  }
  const { row, answer } = await freshTokens();
  const turned = await db
    .update(aiConnections)
    .set({ ...row, usedRefreshHash: hash })
    .where(
      and(
        eq(aiConnections.id, held.id),
        eq(aiConnections.refreshHash, held.refreshHash),
      ),
    );
  // Two refreshes at once: the other one won, and this one may ask again.
  return changedRows(turned) === 1 ? answer : PAUSED;
}

/** The connection behind a token, or why it opens nothing. */
export async function readAiAccess(
  db: Database,
  token: string,
): Promise<
  { actor: AiActor; seen: () => Promise<unknown> } | "unknown" | "off"
> {
  const now = new Date().toISOString();
  const [held] = await db
    .select({
      id: aiConnections.id,
      name: aiConnections.name,
      offAt: aiConnections.offAt,
      accessExpiresAt: aiConnections.accessExpiresAt,
      lastUsedAt: aiConnections.lastUsedAt,
      enabled: appSettings.value,
    })
    .from(aiConnections)
    .leftJoin(appSettings, eq(appSettings.key, AI_SWITCH_KEY))
    .where(eq(aiConnections.accessHash, await sha256Hex(token)))
    .limit(1);
  if (!held?.accessExpiresAt || held.accessExpiresAt <= now) return "unknown";
  if (held.offAt || held.enabled !== "on") return "off";
  return {
    actor: { connectionId: held.id, name: held.name },
    seen: () =>
      held.lastUsedAt && held.lastUsedAt > later(-SEEN_MS)
        ? Promise.resolve()
        : db
            .update(aiConnections)
            .set({ lastUsedAt: now })
            .where(
              and(eq(aiConnections.id, held.id), isNull(aiConnections.offAt)),
            ),
  };
}

/** The app behind a sign-in request, or null when the request cannot be used. */
export async function readSignIn(
  secret: string | undefined,
  request: AiSignIn,
  address: string,
) {
  const client = await readClientId(secret, request.client_id);
  const known = client?.redirects.some((uri) =>
    redirectMatches(uri, request.redirect_uri),
  );
  const meant =
    request.resource === undefined ||
    request.resource.replace(/\/+$/, "") === address;
  return client && known && meant ? client : null;
}

/** The app's address with its answer added. */
export function signInRedirect(
  request: AiSignIn,
  issuer: string,
  answer: { code: string } | { error: string },
): string {
  const url = new URL(request.redirect_uri);
  for (const [key, value] of Object.entries(answer))
    url.searchParams.set(key, value);
  if (request.state !== undefined) url.searchParams.set("state", request.state);
  url.searchParams.set("iss", issuer);
  return url.href;
}
