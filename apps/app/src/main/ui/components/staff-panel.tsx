import { useEffect, useRef, type FormEvent } from "react";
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

/** The shared end-of-list sentinel with automatic loading and inline retry. */
function More({ load, active }: { load: () => void; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !active) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) load();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [active, load]);
  return (
    <div ref={ref} role="status">
      {active ? "Loading more…" : null}
    </div>
  );
}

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
    <div className="flex flex-col gap-2 border-t border-border py-3">
      <div>
        <p className="font-medium">{person.name}</p>
        <p className="text-sm text-muted-foreground">
          {person.phone ?? "No mobile number"} ·{" "}
          {person.workRoleName ?? "No work role"} · {person.status}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={onEdit}>
          Edit
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={onToggleStatus}
        >
          {person.status === "active" ? "Disable" : "Activate"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onDevices}>
          Devices
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onReset}>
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
      <section className="flex flex-col gap-3" aria-labelledby="staff-heading">
        <h3 id="staff-heading" className="font-semibold">
          Staff
        </h3>
        <p className="text-sm text-muted-foreground">
          Only the owner creates staff accounts. Role changes apply immediately
          without signing active staff out.
        </p>
        <div>
          <Button variant="outline" disabled={busy} onClick={onAddStaff}>
            Add staff
          </Button>
        </div>
        {staff.isPending && <p role="status">Loading staff…</p>}
        {staff.isError && <FieldError>{friendlyError(staff.error)}</FieldError>}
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
        {staff.data && people.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No staff accounts yet.
          </p>
        )}
        {staff.hasNextPage && (
          <More
            active={!staff.isFetchingNextPage && !staff.isFetchNextPageError}
            load={() => void staff.fetchNextPage()}
          />
        )}
        {staff.isFetchingNextPage && <p>Loading more staff…</p>}
        {staff.isFetchNextPageError && (
          <div>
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
        className="flex flex-col gap-3 border-t border-border pt-4"
        aria-labelledby="work-roles-heading"
      >
        <h3 id="work-roles-heading" className="font-semibold">
          Work roles
        </h3>
        <p className="text-sm text-muted-foreground">
          Changes apply to everyone assigned this role. Staff stay signed in.
        </p>
        {roles.data?.roles.map((role) => (
          <div
            key={role.id}
            className="flex items-center justify-between gap-3"
          >
            <span className="min-w-0 break-words">{role.name}</span>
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
        {roles.data && roles.data.roles.length === 0 && (
          <p className="text-sm text-muted-foreground">No work roles yet.</p>
        )}
        {roles.isError && <FieldError>{friendlyError(roles.error)}</FieldError>}
        <div>
          <Button variant="outline" disabled={busy} onClick={onAddRole}>
            Add work role
          </Button>
        </div>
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
        editing
          ? "Update the account details and work role."
          : "Only the owner creates staff accounts."
      }
      onBack={onBack}
      backDisabled={busy}
    >
      {loading ? (
        <p role="status">Loading staff…</p>
      ) : (
        <form onSubmit={onSubmit} className="work-page-form">
          <Field>
            <FieldLabel htmlFor="staff-name">Name</FieldLabel>
            <Input
              id="staff-name"
              value={draft.name}
              onChange={(event) => onDraftChange({ name: event.target.value })}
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
          <Field>
            <FieldLabel htmlFor="staff-email">Email (optional)</FieldLabel>
            <Input
              id="staff-email"
              type="email"
              value={draft.email}
              onChange={(event) => onDraftChange({ email: event.target.value })}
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
              onChange={(event) => onDraftChange({ phone: event.target.value })}
              required
              disabled={busy}
            />
          </Field>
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
      {devices.isError && (
        <FieldError>{friendlyError(devices.error)}</FieldError>
      )}
      {deviceRows.map((device) => (
        <div
          key={device.id}
          className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2"
        >
          <div className="min-w-0">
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
              variant="outline"
              disabled={busy}
              onClick={() => onRevoke(person, device)}
            >
              Revoke
            </Button>
          )}
        </div>
      ))}
      {devices.data && deviceRows.length === 0 && <p>No devices found.</p>}
      {devices.hasNextPage && (
        <More
          active={!devices.isFetchingNextPage && !devices.isFetchNextPageError}
          load={() => void devices.fetchNextPage()}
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
