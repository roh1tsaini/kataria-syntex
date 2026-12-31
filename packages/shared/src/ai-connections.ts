/**
 * AI connections (spec.md, AI connections): the contract between Settings, the
 * Connect page and the server.
 *
 * GET    /api/ai                       -> AiOverview (managers)
 * PUT    /api/ai            { on }     -> AiOverview
 * POST   /api/ai/connections { name }  -> AiCode
 * POST   /api/ai/connections/:id/code  -> AiCode
 * PUT    /api/ai/connections/:id { on } -> AiOverview
 * DELETE /api/ai/connections/:id       -> AiOverview
 * GET    /api/ai/connect?<sign-in>     -> AiSignInRequest (open to anyone)
 * POST   /api/ai/connect { ...sign-in, code } -> { redirect }
 */
import { boolean, literal, object, string } from "zod";
import type { output as ZodOutput } from "zod";

export type AiConnection = {
  id: string;
  name: string;
  on: boolean;
  /** `waiting` until an app used the one-time code. */
  state: "waiting" | "expired" | "connected";
  /** What the connected app calls itself, such as `Claude`. */
  app: string | null;
  createdBy: string;
  createdAt: string;
  lastUsedAt: string | null;
};

export type AiOverview = {
  on: boolean;
  /** The address a person gives their AI app. */
  address: string;
  connections: AiConnection[];
};

/** Shown once. Only its hash is kept. */
export type AiCode = {
  id: string;
  name: string;
  code: string;
  expiresAt: string;
  address: string;
};

export const MAX_AI_CONNECTIONS = 30;

export const aiSwitchSchema = object({ on: boolean() }).strict();
export const aiConnectionNameSchema = object({
  name: string()
    .trim()
    .min(1, "Enter a name.")
    .max(60, "Use up to 60 characters."),
}).strict();

/** An AI app's sign-in request, exactly as it opened the Connect page. */
export const aiSignInSchema = object({
  response_type: literal("code"),
  client_id: string().min(1).max(4000),
  redirect_uri: string().min(1).max(500),
  code_challenge: string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: literal("S256"),
  state: string().max(2000).optional(),
  resource: string().max(500).optional(),
  scope: string().max(500).optional(),
});
export type AiSignIn = ZodOutput<typeof aiSignInSchema>;

export const aiConnectSchema = aiSignInSchema.extend({
  code: string().trim().min(1).max(40),
});

export type AiSignInRequest = {
  /** The name the app gave itself. Nobody checked it. */
  app: string;
  /** Where the person is sent afterwards, such as `claude.ai`. */
  site: string;
  /** The app runs on this same computer. */
  local: boolean;
  /** Where Cancel goes. */
  cancel: string;
};
