import { useState, type FormEvent } from "react";
import { ChevronRight } from "lucide-react";
import { fmtDateTime, friendlyError } from "@kataria-syntex/app-core";
import {
  type UseInfiniteQueryResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  devicePlatformLabel,
  type StaffAccount,
  type StaffDevice,
  type WorkRole,
} from "@kataria-syntex/shared";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Field, FieldError, FieldLabel } from "./ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { WorkPage } from "./work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { LoadingButton } from "./loading-button";
import { QueryMore } from "./query-more";
import { RegisterCard } from "./register-card";
import { ScreenNotice } from "./screen-notice";
import { Skeleton } from "./motion";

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

/** Loading rows shaped like the Settings list rows they stand in for. */
function SettingsRowsSkeleton({
  label,
  rows = 3,
  action = false,
}: {
  label: string;
  rows?: number;
  action?: boolean;
}) {
  return (
    <div role="status" aria-label={label} className="settings-list">
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="settings-list-row" aria-hidden>
          <div className="settings-list-main">
            <Skeleton className="h-4 w-40 max-w-full" />
          </div>
          {action ? (
            <Skeleton className="h-(--control-h-sm) w-20 rounded-full" />
          ) : (
            <Skeleton className="h-5 w-16 rounded-(--shape-sm)" />
          )}
        </div>
      ))}
    </div>
  );
}

/** A failed first load names the problem and offers one way to retry. */
function LoadErrorNotice({
  error,
  retrying,
  onRetry,
}: {
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <ScreenNotice
      tone="error"
      action={
        <Button
          size="sm"
          variant="outline"
          disabled={retrying}
          onClick={onRetry}
        >
          Try again
        </Button>
      }
    >
      {friendlyError(error)}
    </ScreenNotice>
  );
}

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
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onOpen}
      className="settings-list-row -mx-(--space-grid) w-[calc(100%+var(--space-grid)*2)] cursor-pointer px-(--space-grid) text-left transition-colors duration-(--duration-fast) ease-(--ease-out) hover:bg-(--surface-hover) active:bg-(--surface-active) focus-visible:outline-solid focus-visible:outline-(length:--focus-outline-w) focus-visible:outline-offset-(length:--field-focus-offset) focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45"
    >
      <span className="settings-list-main">
        <span className="settings-list-title">{person.name}</span>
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
 * The staff and work-role index sections: staff rows show name and status,
 * opening the dedicated staff page on tap; section header actions sit top-aligned
 * at one shared size.
 */
export function StaffSections({
  roles,
  staff,
  busy,
  onAddStaff,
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
  onAddStaff: () => void;
  onOpenStaff: (person: StaffAccount) => void;
  onAddRole: () => void;
  onEditRole: (role: WorkRole) => void;
}) {
  const staffPages = staff.data?.pages ?? [];
  const people = staffPages.flatMap((page) => page.staff);
  return (
    <>
      <section className="settings-section" aria-labelledby="staff-heading">
        <div className="settings-section-header items-start">
          <div className="settings-section-heading">
            <h3 id="staff-heading" className="settings-section-title">
              Staff
            </h3>
            <p className="settings-section-hint">
              Only the owner creates staff accounts. Role changes apply
              immediately without signing active staff out.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={onAddStaff}
          >
            Add staff
          </Button>
        </div>
        {staff.isPending && <SettingsRowsSkeleton label="Loading staff" />}
        {staff.isError && !staff.isFetchNextPageError && (
          <LoadErrorNotice
            error={staff.error}
            retrying={staff.isFetching}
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
              Retry loading staff
            </Button>
          </div>
        )}
      </section>
      <section
        className="settings-section"
        aria-labelledby="work-roles-heading"
      >
        <div className="settings-section-header items-start">
          <div className="settings-section-heading">
            <h3 id="work-roles-heading" className="settings-section-title">
              Work roles
            </h3>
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
          <SettingsRowsSkeleton label="Loading work roles" rows={2} action />
        )}
        {roles.data && (
          <div className="settings-list">
            {roles.data.roles.map((role) => (
              <div key={role.id} className="settings-list-row">
                <p className="settings-list-main settings-list-title">
                  {role.name}
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onEditRole(role)}
                >
                  Edit role
                </Button>
              </div>
            ))}
            {roles.data.roles.length === 0 && (
              <p className="settings-list-empty">No work roles yet.</p>
            )}
          </div>
        )}
        {roles.isError && (
          <LoadErrorNotice
            error={roles.error}
            retrying={roles.isFetching}
            onRetry={() => void roles.refetch()}
          />
        )}
      </section>
    </>
  );
}

/**
 * The dedicated work page for one staff member: account facts and all
 * management actions (Edit, Devices, Disable/Activate, Reset access).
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
  usePendingSaveGuard(busy);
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
          aria-label="Loading staff"
          className="flex w-full max-w-(--content-max-form) flex-col gap-(--space-group)"
        >
          <span className="sr-only">Loading staff</span>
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
        <div className="flex w-full max-w-(--content-max-form) flex-col gap-(--space-group)">
          <div className="ui-surface">
            <div className="mb-(--space-grid) flex flex-wrap items-center gap-(--space-inline)">
              <Badge
                variant={person.status === "active" ? "success" : "outline"}
                className="status-badge"
              >
                {staffStatusLabel(person.status)}
              </Badge>
            </div>
            <dl className="grid gap-(--space-grid) sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-(length:--text-meta) text-muted-foreground">
                  Username
                </dt>
                <dd className="mt-(--space-unit) text-(length:--text-body) wrap-anywhere text-foreground">
                  {person.username}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-(length:--text-meta) text-muted-foreground">
                  Work role
                </dt>
                <dd className="mt-(--space-unit) text-(length:--text-body) wrap-anywhere text-foreground">
                  {person.workRoleName ?? "No work role"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-(length:--text-meta) text-muted-foreground">
                  Mobile number
                </dt>
                <dd className="mt-(--space-unit) text-(length:--text-body) tabular-nums wrap-anywhere text-foreground">
                  {person.phone ?? "No mobile number"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-(length:--text-meta) text-muted-foreground">
                  Email
                </dt>
                <dd className="mt-(--space-unit) text-(length:--text-body) wrap-anywhere text-foreground">
                  {person.email ?? "Not set"}
                </dd>
              </div>
            </dl>
          </div>

          {error && <FieldError>{error}</FieldError>}

          <div className="flex flex-wrap items-center gap-(--space-inline)">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => onEdit(person)}
            >
              Edit
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => onDevices(person)}
            >
              Devices
            </Button>
            <Button
              size="sm"
              variant={
                person.status === "active" ? "destructive-outline" : "outline"
              }
              disabled={busy}
              onClick={() => onToggleStatus(person)}
            >
              {person.status === "active" ? "Disable" : "Activate"}
            </Button>
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={busy}
              onClick={() => onReset(person)}
            >
              Reset access
            </Button>
          </div>
        </div>
      )}
    </WorkPage>
  );
}

/**
 * The dedicated work page for adding or editing a staff account: name,
 * username, email, mobile and work role. The draft lives in the parent so
 * Back can leave the page without discarding it, and a role created from
 * inside the editor can be selected on return.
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
  const snapshot = JSON.stringify(draft);
  // Cold deep links mount while the staff list is still loading, so hold off on
  // capturing the baseline until the hydrated record draft arrives.
  const [baseline, setBaseline] = useState<string | null>(() =>
    loading ? null : snapshot,
  );
  if (loading && baseline !== null) setBaseline(null);
  else if (!loading && baseline === null) setBaseline(snapshot);
  const dirty = !loading && baseline !== null && snapshot !== baseline;
  const { requestBack: confirmBack, dialog } = useDiscardGuard(dirty, onBack);
  const requestBack = () => {
    if (busy) return;
    confirmBack();
  };
  const title = editing
    ? `Edit ${editing.name}`
    : loading
      ? "Edit staff"
      : "Add staff";
  return (
    <WorkPage
      id="staff-form"
      width="form"
      title={title}
      description={
        editing ? undefined : "Only the owner creates staff accounts."
      }
      onBack={requestBack}
      backDisabled={busy}
    >
      {dialog}
      {loading ? (
        <p role="status">Loading staff…</p>
      ) : (
        <form onSubmit={onSubmit} className="work-page-form w-full">
          <div className="grid gap-x-(--space-grid) gap-y-(--space-group) md:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="staff-name">Name</FieldLabel>
              <Input
                id="staff-name"
                value={draft.name}
                onChange={(event) =>
                  onDraftChange({ name: event.target.value })
                }
                maxLength={60}
                required
                disabled={busy}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="staff-username">Username</FieldLabel>
              <Input
                id="staff-username"
                value={draft.username}
                onChange={(event) =>
                  onDraftChange({ username: event.target.value })
                }
                autoComplete="off"
                autoCapitalize="none"
                maxLength={32}
                required
                disabled={busy}
              />
            </Field>
          </div>
          <div className="grid gap-x-(--space-grid) gap-y-(--space-group) md:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="staff-email">Email</FieldLabel>
              <Input
                id="staff-email"
                type="email"
                value={draft.email}
                onChange={(event) =>
                  onDraftChange({ email: event.target.value })
                }
                autoComplete="off"
                maxLength={200}
                disabled={busy}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="staff-phone">Mobile number</FieldLabel>
              <Input
                id="staff-phone"
                type="tel"
                value={draft.phone}
                onChange={(event) =>
                  onDraftChange({ phone: event.target.value })
                }
                required
                disabled={busy}
              />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="staff-role">Role</FieldLabel>
            <Select
              value={draft.workRoleId || null}
              disabled={busy || roles.isPending || roles.isError}
              onValueChange={(value) => {
                if (value) onPickRole(value);
              }}
              sheetTitle="Role"
            >
              <SelectTrigger id="staff-role" layout="field" required>
                <SelectValue placeholder="Choose a work role">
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
                <SelectItem value="__add_role">Add work role…</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {roles.isError && (
            <FieldError>{friendlyError(roles.error)}</FieldError>
          )}
          {error && <FieldError>{error}</FieldError>}
          <div className="work-page-actions">
            <LoadingButton type="submit" loading={busy}>
              {editing ? "Save changes" : "Add staff"}
            </LoadingButton>
          </div>
        </form>
      )}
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
        <SettingsRowsSkeleton label="Loading devices" action />
      )}
      {devices.isError && !devices.isFetchNextPageError && (
        <LoadErrorNotice
          error={devices.error}
          retrying={devices.isFetching}
          onRetry={() => void devices.refetch()}
        />
      )}
      {deviceRows.length > 0 && (
        <RegisterCard>
          <ul className="divide-y divide-border" aria-label="Staff devices">
            {deviceRows.map((device) => (
              <li
                key={device.id}
                className="flex flex-wrap items-center justify-between gap-2 p-4"
              >
                <div className="min-w-0 wrap-anywhere">
                  <p className="font-medium">{device.label}</p>
                  <p className="text-(length:--text-meta) text-muted-foreground">
                    {devicePlatformLabel(device.platform)} · Last active{" "}
                    <time dateTime={device.lastSeenAt}>
                      {fmtDateTime(device.lastSeenAt)}
                    </time>
                    {device.revokedAt ? " · Revoked" : ""}
                  </p>
                </div>
                {!device.revokedAt && person && (
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    disabled={busy}
                    onClick={() => onRevoke(person, device)}
                  >
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </RegisterCard>
      )}
      {devices.data && deviceRows.length === 0 && (
        <div className="settings-list">
          <p className="settings-list-empty">No signed-in devices yet.</p>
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
            Retry loading devices
          </Button>
        </div>
      )}
      {error && <FieldError>{error}</FieldError>}
    </WorkPage>
  );
}
