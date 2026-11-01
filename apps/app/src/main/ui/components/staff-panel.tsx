import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  api,
  ApiError,
  friendlyError,
  useAuth,
} from "@kataria-syntex/app-core";
import type { StaffAccount, StaffDevice } from "@kataria-syntex/shared";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { useConfirm } from "./confirm-dialog";

type Page<T> = { nextCursor: string | null } & T;
type Action = {
  path: string;
  method: "POST" | "PATCH" | "DELETE" | "PUT";
  body?: unknown;
  done?: () => void;
};
type Role = "admin" | "packer";
const roleLabel = (role: StaffAccount["role"]) =>
  role === "super_admin"
    ? "Super Admin"
    : role === "admin"
      ? "Admin"
      : role === "packer"
        ? "Packer"
        : "Not assigned";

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
    <div ref={ref} aria-live="polite">
      {active ? "Loading more…" : null}
    </div>
  );
}

export function StaffPanel({
  userId,
  permissionVersion,
}: {
  userId: string;
  permissionVersion: number;
}) {
  const base = ["owner-security", userId, permissionVersion] as const;
  const queryClient = useQueryClient();
  const verify = useAuth((s) => s.verifyOwnerProof);
  const [proofAction, setProofAction] = useState<Action | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [proofError, setProofError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [editing, setEditing] = useState<StaffAccount | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<Role>("packer");
  const [selected, setSelected] = useState<StaffAccount | null>(null);
  const { confirm, dialog } = useConfirm();
  const staff = useInfiniteQuery({
    queryKey: [...base, "staff"],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<{ staff: StaffAccount[] }>>(
        `/auth/staff${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const registration = useQuery({
    queryKey: [...base, "registrations"],
    queryFn: () => api<{ enabled: boolean }>("/auth/registrations"),
  });
  const devices = useInfiniteQuery({
    queryKey: [...base, "devices", selected?.id],
    enabled: !!selected,
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<Page<{ devices: StaffDevice[] }>>(
        `/auth/staff/${encodeURIComponent(selected?.id ?? "")}/devices${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const mutation = useMutation({
    mutationFn: (action: Action) =>
      api(action.path, { method: action.method, body: action.body }),
    retry: false,
    networkMode: "always",
  });
  const clearForm = () => {
    setEditing(null);
    setName("");
    setPhone("");
    setRole("packer");
  };
  const execute = async (action: Action) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await mutation.mutateAsync(action);
      action.done?.();
      await queryClient.invalidateQueries({ queryKey: base });
    } catch (err) {
      if (err instanceof ApiError && err.code === "recent_totp_required") {
        setProofAction(action);
        setCode("");
        setProofError("");
      } else setError(friendlyError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const prove = async (event: FormEvent) => {
    event.preventDefault();
    if (!proofAction || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setProofError("");
    try {
      await verify(code);
    } catch (err) {
      setProofError(friendlyError(err));
      busyRef.current = false;
      setBusy(false);
      return;
    }
    const currentUser = useAuth.getState().user;
    if (
      currentUser?.id !== userId ||
      currentUser.role !== "super_admin" ||
      currentUser.permissionVersion !== permissionVersion
    ) {
      setProofAction(null);
      setError("Your access changed. Review the action before trying again.");
      busyRef.current = false;
      setBusy(false);
      return;
    }
    const action = proofAction;
    setProofAction(null);
    setCode("");
    busyRef.current = false;
    setBusy(false);
    await execute(action);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !phone.trim()) {
      setError("Enter a name and mobile number.");
      return;
    }
    void execute({
      path: editing
        ? `/auth/staff/${encodeURIComponent(editing.id)}`
        : "/auth/staff",
      method: editing ? "PATCH" : "POST",
      body: { name: name.trim(), phone: phone.trim(), role },
      done: clearForm,
    });
  };
  const changeStatus = async (person: StaffAccount) => {
    const disabled = person.status !== "active";
    if (
      !disabled &&
      !(await confirm({
        title: `Disable ${person.name}?`,
        description: `This stops ${person.name} from signing in and ends their sessions.`,
        confirmLabel: "Disable",
        destructive: true,
      }))
    )
      return;
    if (disabled && !person.phone) {
      setError(
        `Add a mobile number for ${person.name} before activating their account.`,
      );
      return;
    }
    void execute({
      path: `/auth/staff/${encodeURIComponent(person.id)}`,
      method: "PATCH",
      body: { status: disabled ? "active" : "disabled" },
    });
  };
  const revoke = async (person: StaffAccount, device: StaffDevice) => {
    if (
      !(await confirm({
        title: `Revoke ${device.label}?`,
        description: `This signs ${person.name} out on ${device.label}.`,
        confirmLabel: "Revoke device",
        destructive: true,
      }))
    )
      return;
    void execute({
      path: `/auth/staff/${encodeURIComponent(person.id)}/devices/${encodeURIComponent(device.id)}`,
      method: "DELETE",
    });
  };
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3" aria-labelledby="staff-heading">
        <h3 id="staff-heading" className="font-semibold">
          Staff
        </h3>
        <p className="text-sm text-muted-foreground">
          Add staff directly, even when account requests are closed. Role
          changes apply immediately without signing active staff out.
        </p>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <h4 className="font-medium">
            {editing ? `Edit ${editing.name}` : "Add staff"}
          </h4>
          <Field>
            <FieldLabel htmlFor="staff-name">Name</FieldLabel>
            <Input
              id="staff-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              required
              disabled={busy}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="staff-phone">Mobile number</FieldLabel>
            <Input
              id="staff-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
              disabled={busy}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="staff-role">Role</FieldLabel>
            <Select
              value={role}
              onValueChange={(value) => {
                if (value === "admin" || value === "packer") setRole(value);
              }}
              sheetTitle="Role"
            >
              <SelectTrigger id="staff-role" layout="field">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="admin">Admin</SelectItem>
                <SelectItem value="packer">Packer</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {editing ? "Save changes" : "Add staff"}
            </Button>
            {editing && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={clearForm}
              >
                Cancel editing
              </Button>
            )}
          </div>
        </form>
        {error && <FieldError>{error}</FieldError>}
        {staff.isPending && <p>Loading staff…</p>}
        {staff.isError && <FieldError>{friendlyError(staff.error)}</FieldError>}
        {staff.data?.pages
          .flatMap((page) => page.staff)
          .map((person) => (
            <div
              key={person.id}
              className="flex flex-col gap-2 border-t border-border py-3"
            >
              <div>
                <p className="font-medium">{person.name}</p>
                <p className="text-sm text-muted-foreground">
                  {person.phone ?? "No mobile number"} ·{" "}
                  {roleLabel(person.role)} · {person.status}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setEditing(person);
                    setName(person.name);
                    setPhone(person.phone ?? "");
                    setRole(person.role === "admin" ? "admin" : "packer");
                    setError("");
                  }}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void changeStatus(person)}
                >
                  {person.status === "active" ? "Disable" : "Activate"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setSelected(person)}
                >
                  Devices
                </Button>
              </div>
            </div>
          ))}
        {staff.data &&
          staff.data.pages.every((page) => page.staff.length === 0) && (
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
        className="flex flex-col gap-2 border-t border-border pt-4"
        aria-labelledby="requests-heading"
      >
        <h3 id="requests-heading" className="font-semibold">
          Account requests
        </h3>
        {registration.isPending ? (
          <p>Loading account requests…</p>
        ) : registration.isError ? (
          <FieldError>{friendlyError(registration.error)}</FieldError>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {registration.data?.enabled
                ? "Open: people can request an account."
                : "Closed: people cannot request an account."}{" "}
              Super Admin approval is still required for sign-in. Direct staff
              creation remains available.
            </p>
            <div>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void execute({
                    path: "/auth/registrations",
                    method: "PUT",
                    body: { enabled: !registration.data?.enabled },
                  })
                }
              >
                {registration.data?.enabled
                  ? "Close account requests"
                  : "Open account requests"}
              </Button>
            </div>
          </>
        )}
      </section>
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{selected?.name}'s devices</DialogTitle>
            <DialogDescription>
              Revoke a device to sign this person out on it.
            </DialogDescription>
          </DialogHeader>
          {devices.isPending && <p>Loading devices…</p>}
          {devices.isError && (
            <FieldError>{friendlyError(devices.error)}</FieldError>
          )}
          {devices.data?.pages
            .flatMap((page) => page.devices)
            .map((device) => (
              <div
                key={device.id}
                className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-2"
              >
                <div>
                  <p className="font-medium">{device.label}</p>
                  <p className="text-sm text-muted-foreground">
                    {device.platform} · Last seen{" "}
                    {new Date(device.lastSeenAt).toLocaleString()}{" "}
                    {device.revokedAt ? "· Revoked" : ""}
                  </p>
                </div>
                {!device.revokedAt && selected && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void revoke(selected, device)}
                  >
                    Revoke
                  </Button>
                )}
              </div>
            ))}
          {devices.data &&
            devices.data.pages.every((page) => page.devices.length === 0) && (
              <p>No devices found.</p>
            )}
          {devices.hasNextPage && (
            <More
              active={
                !devices.isFetchingNextPage && !devices.isFetchNextPageError
              }
              load={() => void devices.fetchNextPage()}
            />
          )}
          {devices.isFetchNextPageError && (
            <div>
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
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!proofAction}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setProofAction(null);
            setCode("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm with authenticator</DialogTitle>
            <DialogDescription>
              Enter your current authenticator code to complete the requested
              change.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => void prove(event)}
            className="flex flex-col gap-3"
          >
            <Field>
              <FieldLabel htmlFor="owner-proof">Authenticator code</FieldLabel>
              <Input
                id="owner-proof"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                disabled={busy}
              />
            </Field>
            {proofError && <FieldError>{proofError}</FieldError>}
            <Button type="submit" disabled={busy}>
              Confirm
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      {dialog}
    </div>
  );
}
