import { useState, type FormEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ApiError, api } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import {
  telegramAdminsPageSchema,
  telegramAdministratorSchema,
} from "@kataria-syntex/shared/security-admin";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Field, FieldError, FieldLabel } from "./ui/field";
import { useConfirm } from "./confirm-dialog";
import { LoadingButton } from "./loading-button";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { QueryMore } from "./query-more";
import { ScreenNotice } from "./screen-notice";
import type { ExecuteOwnerSecurityAction } from "./owner-security-action";
import { SettingsRowsSkeleton } from "./settings-rows-skeleton";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";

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
      id="setting-telegram"
      className="settings-section"
      aria-labelledby="telegram-admins-heading"
    >
      <div className="settings-section-heading">
        <h2 id="telegram-admins-heading" className="settings-section-title">
          Telegram administrators
        </h2>
        <p className="settings-section-hint">
          These numeric IDs can manage staff accounts, work roles, sign-in codes
          and management logs through the bot. Group membership alone does not
          grant access.
        </p>
      </div>
      <form onSubmit={submit} noValidate className="settings-section-form">
        <Field>
          <FieldLabel htmlFor="telegram-admin-id" required>
            Telegram numeric user ID
          </FieldLabel>
          <Input
            id="telegram-admin-id"
            inputMode="numeric"
            autoComplete="off"
            maxLength={16}
            required
            className="tabular-nums"
            value={telegramId}
            onChange={(event) => setTelegramId(event.target.value)}
            disabled={busy || !primaryOwnerId}
            aria-describedby={error ? "telegram-admin-error" : undefined}
          />
        </Field>
        <LoadingButton type="submit" loading={busy} disabled={!primaryOwnerId}>
          Allow Telegram ID
        </LoadingButton>
      </form>
      {error && <FieldError id="telegram-admin-error">{error}</FieldError>}
      {admins.isPending && (
        <DelayedSkeleton>
          <SettingsRowsSkeleton
            label="Loading Telegram administrators…"
            rows={2}
          />
        </DelayedSkeleton>
      )}
      {admins.isError && !admins.isFetchNextPageError && (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={admins.isFetching}
              onClick={() => void admins.refetch()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(admins.error)}
        </ScreenNotice>
      )}
      {(primaryOwnerId || admins.data) && (
        <div className="settings-list">
          {primaryOwnerId && (
            <div className="settings-list-row">
              <div className="settings-list-main">
                <p className="settings-list-title">Primary owner · fixed</p>
                <p className="break-all text-(length:--text-body) tabular-nums">
                  {primaryOwnerId}
                </p>
                <p className="settings-list-meta">
                  This ID always has owner access and cannot be changed here.
                </p>
              </div>
            </div>
          )}
          {rows.map((row) => {
            const menuItems: MoreMenuItem[] = [
              {
                id: "remove",
                label: "Remove",
                destructive: true,
                disabled: busy,
                onSelect: () => void remove(row.telegramId),
              },
            ];
            return (
              <div key={row.telegramId} className="settings-list-row">
                <div className="settings-list-main">
                  <p className="settings-list-title break-all tabular-nums">
                    {row.telegramId}
                  </p>
                  <p className="settings-list-meta">
                    {row.enabled ? "Allowed" : "Disabled"} · Updated{" "}
                    <time dateTime={row.updatedAt}>
                      {fmtDateTime(row.updatedAt)}
                    </time>
                  </p>
                </div>
                <MoreMenu
                  items={menuItems}
                  label={`Actions for Telegram administrator ${row.telegramId}`}
                  disabled={busy}
                />
              </div>
            );
          })}
          {admins.data && rows.length === 0 && !admins.hasNextPage && (
            <p className="settings-list-empty">
              No additional Telegram administrators are allowed.
            </p>
          )}
        </div>
      )}
      {admins.isFetchNextPageError && (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={admins.isFetchingNextPage}
              onClick={() => void admins.fetchNextPage()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(admins.error)}
        </ScreenNotice>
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
