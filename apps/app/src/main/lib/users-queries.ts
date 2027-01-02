/**
 * User management calls (spec.md People, access and Telegram control). A
 * created sign-in code is deliberately not a query or a mutation: it lives only
 * in the component that shows it, never in a cache.
 */
import { queryOptions } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import type {
  IssuedCode,
  ManagedDevice,
  ManagedUser,
  ProfileInput,
  UserInput,
} from "@kataria-syntex/shared/users";
import { appQueryClient } from "./query";

const userKeys = {
  all: ["users"] as const,
  list: (account: string | null) => ["users", account, "list"] as const,
  devices: (account: string | null, id: string) =>
    ["users", account, "devices", id] as const,
};

const listUsers = async (signal?: AbortSignal) =>
  (await api<{ users: ManagedUser[] }>("/users", { signal })).users;

/** One person as saved now, or undefined once this manager may not see them. */
export async function readUser(id: string) {
  return (await listUsers()).find((user) => user.id === id);
}

export function usersQuery(account: string | null) {
  return queryOptions({
    queryKey: userKeys.list(account),
    queryFn: ({ signal }) => listUsers(signal),
    // Last seen and status move while the page is away. The short window lets
    // the read a hover started serve the page it opens.
    staleTime: 2_000,
  });
}

export function userDevicesQuery(account: string | null, id: string) {
  return queryOptions({
    queryKey: userKeys.devices(account, id),
    queryFn: async ({ signal }) =>
      (
        await api<{ devices: ManagedDevice[] }>(userPath(id, "/devices"), {
          signal,
        })
      ).devices,
    staleTime: 0,
  });
}

const userPath = (id: string, rest = "") =>
  `/users/${encodeURIComponent(id)}${rest}`;

/** Every change shows in the list, the devices and History at once. */
function refresh() {
  void appQueryClient.invalidateQueries({ queryKey: userKeys.all });
  void appQueryClient.invalidateQueries({ queryKey: ["history"] });
}

async function change<T>(request: Promise<T>): Promise<T> {
  const result = await request;
  refresh();
  return result;
}

export function saveUser(input: UserInput, id: string | null) {
  return change(
    api<{ user: ManagedUser }>(id ? userPath(id) : "/users", {
      method: id ? "PUT" : "POST",
      body: input,
    }),
  );
}

/** The signed-in person's own name, phone and email. */
export function saveOwnProfile(input: ProfileInput) {
  return change(
    api<{ ok: boolean }>("/users/me", { method: "PUT", body: input }),
  );
}

export function setUserBlocked(id: string, blocked: boolean) {
  return change(
    api<{ user: ManagedUser }>(userPath(id, blocked ? "/block" : "/unblock"), {
      method: "POST",
    }),
  );
}

export function signOutUser(id: string) {
  return change(
    api<{ ok: boolean }>(userPath(id, "/reset"), { method: "POST" }),
  );
}

export function signOutUserDevice(id: string, deviceId: string) {
  return change(
    api<{ ok: boolean }>(
      userPath(id, `/devices/${encodeURIComponent(deviceId)}`),
      { method: "DELETE" },
    ),
  );
}

export function createSignInCode(id: string) {
  return change(api<IssuedCode>(userPath(id, "/code"), { method: "POST" }));
}
