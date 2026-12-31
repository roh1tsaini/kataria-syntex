import type { AiActor } from "../auth/session";
import type { Database } from "../lib/db";

export type JsonObject = Record<string, unknown>;

export type ToolContext = {
  db: Database;
  actor: AiActor;
  /** Signs what one tool hands to the next, such as a delete's go-ahead. */
  secret: string | undefined;
};

/** One action an AI app may take. */
export type McpTool = {
  name: string;
  title: string;
  /** Written for the AI: when to use it, what it needs, what to do after. */
  description: string;
  inputSchema: JsonObject;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: false;
  };
  run: (context: ToolContext, input: unknown) => Promise<JsonObject>;
};

export type McpPrompt = {
  name: string;
  title: string;
  description: string;
  arguments: { name: string; description: string; required: boolean }[];
  text: (input: Record<string, string>) => string;
};

/**
 * One area of the app opened to AI. A new area is one more of these. Every word
 * of it is read by the AI before its first call, so say each thing once, and
 * answer with names, columns and only what is filled in.
 */
export type McpModule = {
  /** What this area is, for the server's instructions. */
  guide: string;
  tools: readonly McpTool[];
  prompts: readonly McpPrompt[];
};

/** A refusal in words the AI can act on or pass to the person. */
export class ToolError extends Error {}

export const READS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;
