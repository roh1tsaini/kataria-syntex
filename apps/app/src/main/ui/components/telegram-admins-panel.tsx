import { useState, type FormEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import {
  ApiError,
  api,
  fmtDateTime,
  friendlyError,
} from "@kataria-syntex/app-core";
import {
  telegramAdminsPageSchema,
  telegramAdministratorSchema,
} from "@kataria-syntex/shared";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Field, FieldError, FieldLabel } from "./ui/field";
import { useConfirm } from "./confirm-dialog";
import { QueryMore } from "./query-more";
import type { ExecuteOwnerSecurityAction } from "./owner-security-action";

export function TelegramAdminsPanel({
  ownerId,
  permissionVersion,
  busy,
  execute,
}: {
  ownerId: string;
  permissionVersion: number;
  busy: boolean;
  execute: ExecuteOwnerSecurityAction;
}) {
  const [telegramId, setTelegramId] = useState("");
  const [error, setError] = useState("");
  const { confirm, dialog } = useConfirm();
  const admins = useInfiniteQuery({
    queryKey: ["owner-security", ownerId, permissionVersion, "telegram-admins"],
    initialPageParam: "",
    queryFn: async ({ pageParam }) => {
      const query = pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : "";
      const result = await api<unknown>(`/auth/telegram-admins${query}`);
      return telegramAdminsPageSchema.parse(result);
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });
  const pages = admins.data?.pages ?? [];
  const rows = pages.flatMap((page) => page.admins);
  const primaryOwnerId = pages[0]?.primaryOwnerId;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    const parsedId = telegramAdministratorSchema.shape.telegramId.safeParse(
      telegramId.trim(),
    );
    if (!parsedId.success) {
      setError("Enter a valid numeric Telegram user ID.");
      return;
    }
    if (parsedId.data === primaryOwnerId) {
      setError("The primary owner ID is fixed and cannot be changed here.");
      return;
    }
    void execute({
      path: "/auth/telegram-admins",
      method: "POST",
      body: { telegramId: parsedId.data },
      done: () => {
        setTelegramId("");
        setError("");
      },
      failed: (failure) => setError(writeError(failure)),
    });
  };

  const remove = async (id: string) => {
    if (
      !(await confirm({
        title: `Remove Telegram administrator ${id}?`,
        description:
          "This removes their bot administration access and cancels their pending confirmations.",
        confirmLabel: "Remove administrator",
        destructive: true,
      }))
    )
      return;
    setError("");
    void execute({
      path: `/auth/telegram-admins/${encodeURIComponent(id)}`,
      method: "DELETE",
      failed: (failure) => setError(writeError(failure)),
    });
  };

  return (
    <section
      className="settings-section"
      aria-labelledby="telegram-admins-heading"
    >
      <div className="settings-section-heading">
        <h3 id="telegram-admins-heading" className="settings-section-title">
          Telegram administrators
        </h3>
        <p className="settings-section-hint">
          These numeric IDs can manage staff accounts, work roles, sign-in codes
          and management logs through the bot. Group membership alone does not
          grant access.
        </p>
      </div>
      <form onSubmit={submit} className="settings-section-form">
        <Field>
          <FieldLabel htmlFor="telegram-admin-id">
            Telegram numeric user ID
          </FieldLabel>
          <Input
            id="telegram-admin-id"
            inputMode="numeric"
            autoComplete="off"
            maxLength={16}
            required
            value={telegramId}
            onChange={(event) => setTelegramId(event.target.value)}
            disabled={busy || !primaryOwnerId}
            aria-describedby={error ? "telegram-admin-error" : undefined}
          />
        </Field>
        <Button type="submit" disabled={busy || !primaryOwnerId}>
          Allow Telegram ID
        </Button>
      </form>
      {error && (
        <FieldError id="telegram-admin-error" role="alert">
          {error}
        </FieldError>
      )}
      {admins.isPending && (
        <p role="status">Loading Telegram administrators…</p>
      )}
      {admins.isError && !admins.isFetchNextPageError && (
        <div className="flex flex-col items-start gap-2">
          <FieldError>{friendlyError(admins.error)}</FieldError>
          <Button
            variant="outline"
            disabled={admins.isFetching}
            onClick={() => void admins.refetch()}
          >
            Retry loading Telegram administrators
          </Button>
        </div>
      )}
      {(primaryOwnerId || admins.data) && (
        <div className="settings-list">
          {primaryOwnerId && (
            <div className="settings-list-row">
              <div className="settings-list-main">
                <p className="settings-list-title">Primary owner · fixed</p>
                <p className="break-all font-mono text-(length:--text-body) tabular-nums">
                  {primaryOwnerId}
                </p>
                <p className="settings-list-meta">
                  This ID always has owner access and cannot be changed here.
                </p>
              </div>
            </div>
          )}
          {rows.map((row) => (
            <div key={row.telegramId} className="settings-list-row">
              <div className="settings-list-main">
                <p className="settings-list-title break-all font-mono tabular-nums">
                  {row.telegramId}
                </p>
                <p className="settings-list-meta">
                  {row.enabled ? "Allowed" : "Disabled"} · Updated{" "}
                  <time dateTime={row.updatedAt}>
                    {fmtDateTime(row.updatedAt)}
                  </time>
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="border-destructive/40 text-destructive hover:border-destructive/60 hover:bg-(--destructive-soft) hover:text-destructive active:bg-(--destructive-active)"
                disabled={busy}
                aria-label={`Remove Telegram administrator ${row.telegramId}`}
                onClick={() => void remove(row.telegramId)}
              >
                Remove
              </Button>
            </div>
          ))}
          {admins.data && rows.length === 0 && !admins.hasNextPage && (
            <p className="settings-list-empty">
              No additional Telegram administrators are allowed.
            </p>
          )}
        </div>
      )}
      {admins.isFetchNextPageError && (
        <div className="flex flex-col items-start gap-2">
          <FieldError>{friendlyError(admins.error)}</FieldError>
          <Button
            variant="outline"
            disabled={admins.isFetchingNextPage}
            onClick={() => void admins.fetchNextPage()}
          >
            Retry loading Telegram administrators
          </Button>
        </div>
      )}
      {admins.hasNextPage && (
        <QueryMore
          active={!admins.isFetchingNextPage && !admins.isFetchNextPageError}
          loading={admins.isFetchingNextPage}
          load={admins.fetchNextPage}
          loadingLabel="Telegram administrators"
        />
      )}
      {dialog}
    </section>
  );
}

function writeError(error: unknown): string {
  const message = friendlyError(error);
  if (error instanceof ApiError && error.isNetworkError)
    return `${message} Check the list before trying again.`;
  return message;
}
