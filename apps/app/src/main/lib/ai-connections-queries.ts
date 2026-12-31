/**
 * AI connection calls (spec.md, AI connections). A one-time code is never a
 * query or a mutation: it lives only in the window that shows it.
 */
import { queryOptions } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import type {
  AiCode,
  AiOverview,
  AiSignIn,
  AiSignInRequest,
} from "@kataria-syntex/shared/ai-connections";
import { appQueryClient } from "./query";

const key = (account: string | null) => ["ai-connections", account] as const;

export function aiOverviewQuery(account: string | null) {
  return queryOptions({
    queryKey: key(account),
    queryFn: ({ signal }) => api<AiOverview>("/ai", { signal }),
    // An app connects, and is last used, while this page is away.
    staleTime: 2_000,
  });
}

const connectionPath = (id: string, rest = "") =>
  `/ai/connections/${encodeURIComponent(id)}${rest}`;

/** Every answer that carries the list becomes the list. */
async function change(account: string | null, request: Promise<AiOverview>) {
  const overview = await request;
  appQueryClient.setQueryData(key(account), overview);
  void appQueryClient.invalidateQueries({ queryKey: ["history"] });
}

export const setAiEnabled = (account: string | null, on: boolean) =>
  change(account, api("/ai", { method: "PUT", body: { on } }));

export const setAiConnectionOn = (
  account: string | null,
  id: string,
  on: boolean,
) => change(account, api(connectionPath(id), { method: "PUT", body: { on } }));

export const removeAiConnection = (account: string | null, id: string) =>
  change(account, api(connectionPath(id), { method: "DELETE" }));

async function issued(request: Promise<AiCode>): Promise<AiCode> {
  const code = await request;
  void appQueryClient.invalidateQueries({ queryKey: ["ai-connections"] });
  void appQueryClient.invalidateQueries({ queryKey: ["history"] });
  return code;
}

export const createAiConnection = (name: string) =>
  issued(api("/ai/connections", { method: "POST", body: { name } }));

export const renewAiCode = (id: string) =>
  issued(api(connectionPath(id, "/code"), { method: "POST" }));

/** The AI app's own request, read back by the server. No sign-in needed. */
export const readAiSignIn = (search: string) =>
  api<AiSignInRequest>(`/ai/connect${search}`);

export const approveAiSignIn = (request: AiSignIn, code: string) =>
  api<{ redirect: string }>("/ai/connect", {
    method: "POST",
    body: { ...request, code },
  });
