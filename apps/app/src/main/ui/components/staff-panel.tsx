import { useMemo, useEffect, useRef, useState, type FormEvent } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { fmtDateTime } from "@kataria-syntex/app-core/format-date";
import {
  type UseInfiniteQueryResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { devicePlatformLabel } from "@kataria-syntex/shared/devices";
import type { StaffAccount, StaffDevice } from "@kataria-syntex/shared/auth";
import type { WorkRole } from "@kataria-syntex/shared/work-role";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { LoadErrorNotice } from "./ui/load-error-notice";
import { Field, FieldError, FieldLabel } from "./ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { WorkPage } from "./work-page";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import { DelayedSkeleton } from "@/ui/hooks/use-loading-delay";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { LoadingButton } from "./loading-button";
import { MoreMenu, type MoreMenuItem } from "./more-menu";
import { QueryMore } from "./query-more";
import { ScreenNotice } from "./screen-notice";
import { Skeleton } from "./motion";
import { SettingsRowsSkeleton } from "./settings-rows-skeleton";
import { WorkLayerSkeleton } from "./work-layer-skeleton";
import "@/ui/styles/job-work.css";

export type StaffDraft = {
  name: string;
  username: string;
  email: string;
  phone: string;
  workRoleId: string;
};

export function emptyStaffDraft(): StaffDraft {
  return { name: "", username: "", email: "", phone: "", workRoleId: "" };
}

export function staffDraftFrom(person: StaffAccount): StaffDraft {
  return {
    name: person.name,
    username: person.username,
    email: person.email ?? "",
    phone: person.phone ?? "",
    workRoleId: person.workRoleId ?? "",
  };
}

type Page<T> = { nextCursor: string | null } & T;
export type StaffPage = Page<{ staff: StaffAccount[] }>;
export type StaffDevicesQueryPage = Page<{ devices: StaffDevice[] }>;

function staffStatusLabel(status: StaffAccount["status"]): string {
  return status === "active" ? "Active" : "Disabled";
}

function StaffRow({
  person,
  disabled,
  onOpen,
}: {
  person: StaffAccount;
  disabled: boolean;
  onOpen: () => void;
}) {
  const meta = [person.workRoleName ?? "No work role", person.username]
    .filter(Boolean)
    .join(" · ");
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onOpen}
      className="settings-list-row -mx-(--space-grid) w-[calc(100%+var(--space-grid)*2)] cursor-pointer px-(--space-grid) text-left transition-colors duration-(--duration-fast) ease-(--ease-out) hover:bg-(--surface-hover) active:bg-(--surface-active) focus-visible:outline-solid focus-visible:outline-(length:--focus-outline-w) focus-visible:outline-offset-(length:--field-focus-offset) focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45"
    >
      <span className="settings-list-main">
        <span className="settings-list-title">{person.name}</span>
        <span className="settings-list-meta">{meta}</span>
      </span>
      <span className="flex shrink-0 items-center gap-(--space-inline)">
        <Badge
          variant={person.status === "active" ? "success" : "outline"}
          className="status-badge"
        >
          {staffStatusLabel(person.status)}
        </Badge>
        <ChevronRight
          className="size-(--icon-size) text-muted-foreground"
          aria-hidden
        />
      </span>
    </button>
  );
}

/**
 * The staff and work-role index sections: staff rows show name, role, username
 * and status, opening the dedicated staff page on tap; section header actions
 * sit top-aligned at one shared size. Staff registration happens only through
 * the owner's Telegram channel, so there is no in-app Add staff action.
 */
export function StaffSections({
  roles,
  staff,
  busy,
  onOpenStaff,
  onAddRole,
  onEditRole,
}: {
  roles: UseQueryResult<{ roles: WorkRole[] }>;
  staff: UseInfiniteQueryResult<
    { pages: StaffPage[]; pageParams: unknown[] },
    Error
  >;
  busy: boolean;
  onOpenStaff: (person: StaffAccount) => void;
  onAddRole: () => void;
  onEditRole: (role: WorkRole) => void;
}) {
  const staffPages = staff.data?.pages ?? [];
  const people = staffPages.flatMap((page) => page.staff);
  return (
    <>
      <section
        id="setting-staff"
        className="settings-section"
        aria-labelledby="staff-heading"
      >
        <div className="settings-section-header items-start">
          <div className="settings-section-heading">
            <h2 id="staff-heading" className="settings-section-title">
              Staff
            </h2>
            <p className="settings-section-hint">
              Role changes apply immediately without signing active staff out.
            </p>
          </div>
        </div>
        {staff.isPending && (
          <DelayedSkeleton>
            <SettingsRowsSkeleton label="Loading staff…" twoLine />
          </DelayedSkeleton>
        )}
        {staff.isError && !staff.isFetchNextPageError && (
          <LoadErrorNotice
            message={friendlyError(staff.error)}
            busy={staff.isFetching}
            onRetry={() => void staff.refetch()}
          />
        )}
        {staff.data && (
          <div className="settings-list overflow-clip">
            {people.map((person) => (
              <StaffRow
                key={person.id}
                person={person}
                disabled={busy}
                onOpen={() => onOpenStaff(person)}
              />
            ))}
            {people.length === 0 && (
              <p className="settings-list-empty">No staff accounts yet.</p>
            )}
          </div>
        )}
        {staff.hasNextPage && (
          <QueryMore
            active={!staff.isFetching && !staff.isFetchNextPageError}
            loading={staff.isFetchingNextPage}
            load={staff.fetchNextPage}
            loadingLabel="staff"
          />
        )}
        {staff.isFetchNextPageError && (
          <div className="flex flex-col items-start gap-2">
            <FieldError>{friendlyError(staff.error)}</FieldError>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void staff.fetchNextPage()}
            >
              Try again
            </Button>
          </div>
        )}
      </section>
      <section
        id="setting-work-roles"
        className="settings-section"
        aria-labelledby="work-roles-heading"
      >
        <div className="settings-section-header items-start">
          <div className="settings-section-heading">
            <h2 id="work-roles-heading" className="settings-section-title">
              Work roles
            </h2>
            <p className="settings-section-hint">
              Changes apply to everyone assigned this role. Staff stay signed
              in.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={onAddRole}
          >
            Add work role
          </Button>
        </div>
        {roles.isPending && (
          <DelayedSkeleton>
            <SettingsRowsSkeleton label="Loading work roles…" rows={2} action />
          </DelayedSkeleton>
        )}
        {roles.data && (
          <div className="settings-list">
            {roles.data.roles.map((role) => {
              const menuItems: MoreMenuItem[] = [
                {
                  id: "edit",
                  label: "Edit role",
                  disabled: busy,
                  onSelect: () => onEditRole(role),
                },
              ];
              return (
                <div key={role.id} className="settings-list-row">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onEditRole(role)}
                    className="settings-list-main settings-list-title cursor-pointer text-left"
                  >
                    {role.name}
                  </button>
                  <MoreMenu
                    items={menuItems}
                    label={`Actions for ${role.name}`}
                    disabled={busy}
                  />
                </div>
              );
            })}
            {roles.data.roles.length === 0 && (
              <p className="settings-list-empty">No work roles yet.</p>
            )}
          </div>
        )}
        {roles.isError && (
          <LoadErrorNotice
            message={friendlyError(roles.error)}
            busy={roles.isFetching}
            onRetry={() => void roles.refetch()}
          />
        )}
      </section>
    </>
  );
}

/**
 * The dedicated work page for one staff member: account facts and all
 * management actions (Edit staff, Devices, Disable/Activate, Reset access).
 */
export function StaffDetailPage({
  person,
  busy,
  error,
  onBack,
  onEdit,
  onToggleStatus,
  onDevices,
  onReset,
}: {
  person: StaffAccount | null;
  busy: boolean;
  error: string;
  onBack: () => void;
  onEdit: (person: StaffAccount) => void;
  onToggleStatus: (person: StaffAccount) => void;
  onDevices: (person: StaffAccount) => void;
  onReset: (person: StaffAccount) => void;
}) {
  const phone = useFormFactor();
  usePendingSaveGuard(busy);
  const moreItems: MoreMenuItem[] = person
    ? [
        {
          id: "devices",
          label: "Devices",
          disabled: busy,
          onSelect: () => onDevices(person),
        },
        {
          id: "toggle-status",
          label: person.status === "active" ? "Disable" : "Activate",
          destructive: person.status === "active",
          disabled: busy,
          onSelect: () => onToggleStatus(person),
        },
      ]
    : [];
  const actions = person ? (
    <>
      <MoreMenu items={moreItems} label="More staff actions" disabled={busy} />
      <Button disabled={busy} onClick={() => onEdit(person)}>
        Edit staff
      </Button>
    </>
  ) : null;
  return (
    <WorkPage
      id="staff-detail"
      width="compact"
      title={person?.name ?? "Staff"}
      onBack={onBack}
      backDisabled={busy}
    >
      {!person ? (
        <div
          role="status"
          aria-label="Loading staff…"
          className="flex w-full flex-col gap-(--space-group)"
        >
          <span className="sr-only">Loading staff…</span>
          <div className="ui-surface" aria-hidden>
            <Skeleton className="mb-(--space-grid) h-5 w-16 rounded-(--shape-sm)" />
            <div className="grid gap-(--space-grid) sm:grid-cols-2">
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="min-w-0 space-y-2">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-4 w-36 max-w-full" />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
          <section
            className="ui-surface job-summary"
            aria-label="Staff summary"
          >
            <div className="job-summary-head">
              <div className="job-summary-lead">
                <span className="job-summary-label">Status</span>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={person.status === "active" ? "success" : "outline"}
                    className="status-badge"
                  >
                    {staffStatusLabel(person.status)}
                  </Badge>
                </div>
              </div>
              {!phone && <div className="job-summary-actions">{actions}</div>}
            </div>
            <dl className="job-facts">
              <div>
                <dt>Username</dt>
                <dd>{person.username}</dd>
              </div>
              <div>
                <dt>Work role</dt>
                <dd>{person.workRoleName ?? "No work role"}</dd>
              </div>
              <div>
                <dt>Mobile number</dt>
                <dd>{person.phone ?? "No mobile number"}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>{person.email ?? "Not set"}</dd>
              </div>
            </dl>
          </section>
          <div className="job-detail-danger">
            <Button
              variant="destructive-outline"
              disabled={busy}
              onClick={() => onReset(person)}
            >
              Reset access
            </Button>
          </div>
          {phone && (
            <div className="work-page-actions job-detail-footer">{actions}</div>
          )}
        </>
      )}
    </WorkPage>
  );
}

/**
 * The dedicated work page for editing a staff account: name, username, email,
 * mobile and work role. The draft lives in the parent so Back can leave the
 * page without discarding it, and a role created from inside the editor can
 * be selected on return. Staff registration happens only through the owner's
 * Telegram channel; this page edits existing accounts.
 */
export function StaffFormPage({
  editing,
  loading,
  draft,
  onDraftChange,
  roles,
  busy,
  error,
  onBack,
  onSubmit,
  onPickRole,
}: {
  /** The person being edited, once resolved from the loaded pages. */
  editing: StaffAccount | null;
  /** The edit target is requested but the pages have not resolved it yet. */
  loading: boolean;
  draft: StaffDraft;
  onDraftChange: (patch: Partial<StaffDraft>) => void;
  roles: UseQueryResult<{ roles: WorkRole[] }>;
  busy: boolean;
  error: string;
  onBack: () => void;
  onSubmit: (event: FormEvent) => void;
  onPickRole: (value: string) => void;
}) {
  usePendingSaveGuard(busy);
  const snapshot = useMemo(() => JSON.stringify(draft), [draft]);
  // Cold deep links mount while the staff list is still loading, so hold off on
  // capturing the baseline until the hydrated record draft arrives.
  const [baseline, setBaseline] = useState<string | null>(() =>
    loading ? null : snapshot,
  );
  if (loading && baseline !== null) setBaseline(null);
  else if (!loading && baseline === null) setBaseline(snapshot);
  const dirty = !loading && baseline !== null && snapshot !== baseline;
  // The draft lives in the security panel, so browser Back steps back to
  // the index with it intact instead of asking to discard it.
  const { requestBack: confirmBack, dialog } = useDiscardGuard(
    dirty,
    onBack,
    undefined,
    { askOnBrowserBack: false },
  );
  const requestBack = () => {
    if (busy) return;
    confirmBack();
  };
  const noticeRef = useRef<HTMLDivElement>(null);
  // Save sits in the pinned bar, so bring a new problem into view.
  useEffect(() => {
    if (error)
      noticeRef.current?.scrollIntoView({
        block: "nearest",
        behavior: "instant",
      });
  }, [error]);
  // The loaded editor targets a fetched staff name, so its title stays a
  // placeholder bar; the static save action is real chrome.
  if (loading)
    return (
      <WorkLayerSkeleton
        width="form"
        actionLabel="Save changes"
        onBack={requestBack}
      />
    );
  const title = editing ? `Edit ${editing.name}` : "Edit staff";
  return (
    <WorkPage
      id="staff-form"
      width="form"
      title={title}
      onBack={requestBack}
      backDisabled={busy}
    >
      {dialog}
      <form onSubmit={onSubmit} className="work-page-form w-full">
        {error && (
          <div ref={noticeRef}>
            <ScreenNotice tone="error">{error}</ScreenNotice>
          </div>
        )}
        <div className="job-field-grid">
          <Field>
            <FieldLabel htmlFor="staff-name" required>
              Name
            </FieldLabel>
            <Input
              id="staff-name"
              value={draft.name}
              onChange={(event) => onDraftChange({ name: event.target.value })}
              maxLength={60}
              autoComplete="off"
              autoCapitalize="words"
              required
              disabled={busy}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="staff-username" required>
              Username
            </FieldLabel>
            <Input
              id="staff-username"
              value={draft.username}
              onChange={(event) =>
                onDraftChange({ username: event.target.value })
              }
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={32}
              required
              disabled={busy}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="staff-phone" required>
              Mobile number
            </FieldLabel>
            <Input
              id="staff-phone"
              type="tel"
              value={draft.phone}
              onChange={(event) => onDraftChange({ phone: event.target.value })}
              autoComplete="off"
              required
              disabled={busy}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="staff-role" required>
              Work role
            </FieldLabel>
            <Select
              value={draft.workRoleId || null}
              disabled={busy || roles.isPending || roles.isError}
              onValueChange={(value) => {
                if (value) onPickRole(value);
              }}
              sheetTitle="Work role"
            >
              <SelectTrigger id="staff-role" layout="field" required>
                <SelectValue placeholder="Choose work role">
                  {
                    roles.data?.roles.find(
                      (role) => role.id === draft.workRoleId,
                    )?.name
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {roles.data?.roles.map((role) => (
                  <SelectItem key={role.id} value={role.id}>
                    {role.name}
                  </SelectItem>
                ))}
                {!roles.data?.roles.some(
                  (role) =>
                    role.allWorkPermissions &&
                    role.name === "All work permissions",
                ) && (
                  <SelectItem value="__all_work">
                    All work permissions
                  </SelectItem>
                )}
                <SelectItem value="__add_role" className="ui-menu-add-row">
                  <span className="flex items-center gap-2">
                    <Plus aria-hidden="true" />
                    Add work role…
                  </span>
                </SelectItem>
              </SelectContent>
            </Select>
            {roles.isError && (
              <FieldError>{friendlyError(roles.error)}</FieldError>
            )}
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor="staff-email">Email</FieldLabel>
          <Input
            id="staff-email"
            type="email"
            value={draft.email}
            onChange={(event) => onDraftChange({ email: event.target.value })}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={200}
            disabled={busy}
          />
        </Field>
        <div className="work-page-actions">
          <LoadingButton type="submit" loading={busy}>
            Save changes
          </LoadingButton>
        </div>
      </form>
    </WorkPage>
  );
}

/**
 * The dedicated work page listing one staff member's devices; revoke signs
 * that person out on the device.
 */
export function StaffDevicesPage({
  person,
  devices,
  busy,
  error,
  onBack,
  onRevoke,
}: {
  person: StaffAccount | null;
  devices: UseInfiniteQueryResult<
    { pages: StaffDevicesQueryPage[]; pageParams: unknown[] },
    Error
  >;
  busy: boolean;
  error: string;
  onBack: () => void;
  onRevoke: (person: StaffAccount, device: StaffDevice) => void;
}) {
  const deviceRows = devices.data?.pages.flatMap((page) => page.devices) ?? [];
  return (
    <WorkPage
      id="staff-devices"
      width="compact"
      title={person ? `${person.name}'s devices` : "Staff devices"}
      description="Revoke a device to sign this person out on it."
      onBack={onBack}
      backDisabled={busy}
    >
      {(!person || devices.isPending) && (
        <DelayedSkeleton>
          <SettingsRowsSkeleton label="Loading devices…" action twoLine />
        </DelayedSkeleton>
      )}
      {devices.isError && !devices.isFetchNextPageError && (
        <LoadErrorNotice
          message={friendlyError(devices.error)}
          busy={devices.isFetching}
          onRetry={() => void devices.refetch()}
        />
      )}
      {deviceRows.length > 0 && (
        <ul className="settings-list" aria-label="Staff devices">
          {deviceRows.map((device) => {
            const menuItems: MoreMenuItem[] =
              !device.revokedAt && person
                ? [
                    {
                      id: "revoke",
                      label: "Revoke",
                      destructive: true,
                      disabled: busy,
                      onSelect: () => onRevoke(person, device),
                    },
                  ]
                : [];
            return (
              <li key={device.id} className="settings-list-row">
                <div className="settings-list-main">
                  <p className="settings-list-title">{device.label}</p>
                  <p className="settings-list-meta">
                    {devicePlatformLabel(device.platform)} · Last active{" "}
                    <time dateTime={device.lastSeenAt}>
                      {fmtDateTime(device.lastSeenAt)}
                    </time>
                    {device.revokedAt ? " · Revoked" : ""}
                  </p>
                </div>
                <div className="settings-list-actions">
                  <MoreMenu
                    items={menuItems}
                    label={`Actions for ${device.label}`}
                    disabled={busy}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {devices.data && deviceRows.length === 0 && (
        <div className="settings-list">
          <p className="settings-list-empty">No devices yet</p>
        </div>
      )}
      {devices.hasNextPage && (
        <QueryMore
          active={!devices.isFetching && !devices.isFetchNextPageError}
          loading={devices.isFetchingNextPage}
          load={devices.fetchNextPage}
          loadingLabel="devices"
        />
      )}
      {devices.isFetchNextPageError && (
        <div className="flex flex-col items-start gap-2">
          <FieldError>{friendlyError(devices.error)}</FieldError>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void devices.fetchNextPage()}
          >
            Try again
          </Button>
        </div>
      )}
      {error && <FieldError>{error}</FieldError>}
    </WorkPage>
  );
}
