import type { FormEvent } from "react";
import { friendlyError } from "@kataria-syntex/app-core";
import {
  type UseInfiniteQueryResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  type StaffAccount,
  type StaffDevice,
  type WorkRole,
} from "@kataria-syntex/shared";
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
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { LoadingButton } from "./loading-button";
import { QueryMore } from "./query-more";
import { RegisterCard } from "./register-card";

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

function StaffRow({
  person,
  busy,
  onEdit,
  onToggleStatus,
  onReset,
  onDevices,
}: {
  person: StaffAccount;
  busy: boolean;
  onEdit: () => void;
  onToggleStatus: () => void;
  onReset: () => void;
  onDevices: () => void;
}) {
  return (
    <div className="settings-list-row">
      <div className="settings-list-main">
        <p className="settings-list-title">{person.name}</p>
        <p className="settings-list-meta">
          {person.phone ?? "No mobile number"} ·{" "}
          {person.workRoleName ?? "No work role"} · {person.status}
        </p>
      </div>
      <div className="settings-list-actions">
        <Button size="sm" variant="outline" disabled={busy} onClick={onEdit}>
          Edit
        </Button>
        <Button
          size="sm"
          variant={person.status === "active" ? "destructive" : "outline"}
          disabled={busy}
          onClick={onToggleStatus}
        >
          {person.status === "active" ? "Disable" : "Activate"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onDevices}>
          Devices
        </Button>
        <Button
          size="sm"
          variant="destructive"
          disabled={busy}
          onClick={onReset}
        >
          Reset access
        </Button>
      </div>
    </div>
  );
}

/**
 * The staff and work-role index sections: short rows with one action each,
 * no inline forms. Add and edit open dedicated work pages.
 */
export function StaffSections({
  roles,
  staff,
  busy,
  onAddStaff,
  onEditStaff,
  onToggleStatus,
  onResetStaff,
  onOpenDevices,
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
  onEditStaff: (person: StaffAccount) => void;
  onToggleStatus: (person: StaffAccount) => void;
  onResetStaff: (person: StaffAccount) => void;
  onOpenDevices: (person: StaffAccount) => void;
  onAddRole: () => void;
  onEditRole: (role: WorkRole) => void;
}) {
  const staffPages = staff.data?.pages ?? [];
  const people = staffPages.flatMap((page) => page.staff);
  return (
    <>
      <section className="settings-section" aria-labelledby="staff-heading">
        <div className="settings-section-header">
          <div className="settings-section-heading">
            <h3 id="staff-heading" className="settings-section-title">
              Staff
            </h3>
            <p className="settings-section-hint">
              Only the owner creates staff accounts. Role changes apply
              immediately without signing active staff out.
            </p>
          </div>
          <Button variant="outline" disabled={busy} onClick={onAddStaff}>
            Add staff
          </Button>
        </div>
        {staff.isPending && <p role="status">Loading staff…</p>}
        {staff.isError && !staff.isFetchNextPageError && (
          <FieldError>{friendlyError(staff.error)}</FieldError>
        )}
        {staff.data && (
          <div className="settings-list">
            {people.map((person) => (
              <StaffRow
                key={person.id}
                person={person}
                busy={busy}
                onEdit={() => onEditStaff(person)}
                onToggleStatus={() => onToggleStatus(person)}
                onReset={() => onResetStaff(person)}
                onDevices={() => onOpenDevices(person)}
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
        <div className="settings-section-header">
          <div className="settings-section-heading">
            <h3 id="work-roles-heading" className="settings-section-title">
              Work roles
            </h3>
            <p className="settings-section-hint">
              Changes apply to everyone assigned this role. Staff stay signed
              in.
            </p>
          </div>
          <Button variant="outline" disabled={busy} onClick={onAddRole}>
            Add work role
          </Button>
        </div>
        {roles.data && (
          <div className="settings-list">
            {roles.data.roles.map((role) => (
              <div key={role.id} className="settings-list-row">
                <p className="settings-list-main settings-list-title">
                  {role.name}
                </p>
                <Button
                  size="sm"
                  variant="outline"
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
        {roles.isError && <FieldError>{friendlyError(roles.error)}</FieldError>}
      </section>
    </>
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
  const title = editing
    ? `Edit ${editing.name}`
    : loading
      ? "Edit staff"
      : "Add staff";
  return (
    <WorkPage
      id="staff-form"
      title={title}
      description={
        editing ? undefined : "Only the owner creates staff accounts."
      }
      onBack={onBack}
      backDisabled={busy}
    >
      {loading ? (
        <p role="status">Loading staff…</p>
      ) : (
        <form onSubmit={onSubmit} className="work-page-form">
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
              <FieldLabel htmlFor="staff-email">Email (optional)</FieldLabel>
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
              <SelectTrigger id="staff-role" layout="field">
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
                <SelectItem value="__add_role">Add role…</SelectItem>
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
      title={person ? `${person.name}'s devices` : "Staff devices"}
      description="Revoke a device to sign this person out on it."
      onBack={onBack}
      backDisabled={busy}
    >
      {!person && <p role="status">Loading staff…</p>}
      {devices.isPending && <p role="status">Loading devices…</p>}
      {devices.isError && !devices.isFetchNextPageError && (
        <FieldError>{friendlyError(devices.error)}</FieldError>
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
                  <p className="text-sm text-muted-foreground">
                    {device.platform} · Last seen{" "}
                    {new Date(device.lastSeenAt).toLocaleString()}{" "}
                    {device.revokedAt ? "· Revoked" : ""}
                  </p>
                </div>
                {!device.revokedAt && person && (
                  <Button
                    size="sm"
                    variant="destructive"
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
      {devices.data && deviceRows.length === 0 && <p>No devices found.</p>}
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
