import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { LogOut } from "lucide-react";
import { ApiError, api } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { toastError } from "@kataria-syntex/app-core/toast";
import {
  workRoleSchema,
  type WorkRole,
  type WorkRoleInput,
} from "@kataria-syntex/shared/work-role";
import type { StaffAccount, StaffDevice } from "@kataria-syntex/shared/auth";
import { LoadingButton } from "./loading-button";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import { Field, FieldError, FieldLabel } from "./ui/field";
import { CodeInput } from "./code-input";
import { useConfirm } from "./confirm-dialog";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { SheetTopBar } from "./ui/sheet-top-bar";
import { nearestScrollContainer } from "./work-page";
import {
  TASK_PARAM,
  parseSecurityTasks,
  serializeSecurityTaskLayer,
  withTaskStack,
  type SecurityTaskLayer,
} from "@/ui/lib/task-stack";
import { reestablishSaveTrap } from "@/ui/lib/save-guard";
import { useLayerScrollMemory } from "@/ui/lib/work-layers";
import { hasOpenWorkDialog } from "@/ui/lib/overlay-registry";
import { StaffLoginCodes } from "./staff-login-codes";
import { ManagementEventsPanel } from "./management-events-panel";
import { TelegramAdminsPanel } from "./telegram-admins-panel";
import {
  StaffDetailPage,
  StaffSections,
  StaffFormPage,
  StaffDevicesPage,
  emptyStaffDraft,
  staffDraftFrom,
  type StaffDraft,
  type StaffPage,
  type StaffDevicesQueryPage,
} from "./staff-panel";
import { WorkRolePage } from "./work-role-page";
import type {
  ExecuteOwnerSecurityAction,
  OwnerSecurityAction,
} from "./owner-security-action";

function roleResult(result: unknown): WorkRole {
  if (!result || typeof result !== "object" || !("role" in result))
    throw new ApiError(502, "network_error");
  return workRoleSchema.parse(result.role);
}

/**
 * The Security section of Settings. The index lists focused sections (your
 * access, sign-in codes, staff, work roles, Telegram administrators,
 * management history). Staff add/edit, work-role editing and staff device
 * lists open dedicated work pages inside the shell; Back walks through the
 * open task pages before leaving Settings.
 */
export function SecurityPanel({
  renderIndex,
}: {
  renderIndex?: (index: ReactNode) => ReactNode;
}) {
  const user = useAuth((state) => state.user);
  const logout = useAuth((state) => state.logout);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const base = ["owner-security", user?.id, user?.permissionVersion] as const;
  const queryClient = useQueryClient();
  const verify = useAuth((s) => s.verifyOwnerProof);
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const busyRef = useRef(false);
  const [proofAction, setProofAction] = useState<OwnerSecurityAction | null>(
    null,
  );
  const [code, setCode] = useState("");
  const [proofError, setProofError] = useState("");
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<StaffDraft>(emptyStaffDraft);
  const { confirm, dialog } = useConfirm();
  const rootRef = useRef<HTMLDivElement>(null);
  const phone = useFormFactor();
  const proofFormId = useId();
  const proofInputRef = useRef<HTMLInputElement>(null);
  const closeProof = useCallback(() => {
    setProofAction(null);
    setCode("");
    setProofError("");
  }, []);

  const userId = user?.id ?? "";
  const permissionVersion = user?.permissionVersion ?? 0;
  const isOwner = user?.role === "super_admin";

  // --- Task pages (the `task` search parameter) --------------------------
  const layers = useMemo(
    () => (isOwner ? parseSecurityTasks(params.get(TASK_PARAM)) : []),
    [params, isOwner],
  );
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const hostOpen = layers.length > 0;

  const popTaskTo = useCallback(
    (index: number) => {
      setError("");
      setParams(
        (current) =>
          withTaskStack(
            current,
            parseSecurityTasks(current.get(TASK_PARAM)).slice(0, index),
            serializeSecurityTaskLayer,
          ),
        { replace: true },
      );
      reestablishSaveTrap();
    },
    [setParams],
  );
  const pushTask = useCallback(
    (layer: SecurityTaskLayer) => {
      setParams(
        (current) =>
          withTaskStack(
            current,
            [...parseSecurityTasks(current.get(TASK_PARAM)), layer],
            serializeSecurityTaskLayer,
          ),
        { replace: false },
      );
      reestablishSaveTrap();
    },
    [setParams],
  );

  useLayerScrollMemory(rootRef, layers.length);

  // When a layer closes, focus the page that is now on top (or, back on the
  // index, the Settings heading), unless a confirmation dialog owns focus.
  const focusDepth = useRef(layers.length);
  useLayoutEffect(() => {
    const previous = focusDepth.current;
    focusDepth.current = layers.length;
    if (layers.length >= previous) return;
    if (hasOpenWorkDialog()) return;
    const container = nearestScrollContainer(rootRef.current);
    const visible = Array.from(
      container?.querySelectorAll<HTMLElement>(
        "[data-work-page] .page-title",
      ) ?? [],
    ).find((element) => element.getClientRects().length > 0);
    const fallback = container?.querySelector<HTMLElement>(".page-title");
    (visible ?? fallback)?.focus({ preventScroll: true });
  }, [layers]);

  // --- Data ---------------------------------------------------------------
  const roles = useQuery({
    queryKey: [...base, "work-roles"],
    enabled: isOwner,
    queryFn: () => api<{ roles: WorkRole[] }>("/auth/work-roles"),
  });
  const staff = useInfiniteQuery({
    queryKey: [...base, "staff"],
    enabled: isOwner,
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<StaffPage>(
        `/auth/staff${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const staffLayer = layers.find(
    (layer) => layer.kind === "staff-new" || layer.kind === "staff-edit",
  );
  const roleLayer = layers.find(
    (layer) => layer.kind === "role-new" || layer.kind === "role-edit",
  );
  const devicesLayer = layers.find((layer) => layer.kind === "staff-devices");
  const devicesTarget = devicesLayer?.id ?? null;

  const people = useMemo(
    () => staff.data?.pages.flatMap((page) => page.staff) ?? [],
    [staff.data],
  );
  const staffSettled = Boolean(
    staff.isError ||
    staff.isFetchNextPageError ||
    (staff.data &&
      !staff.hasNextPage &&
      !staff.isFetchingNextPage &&
      !staff.isFetchNextPageError),
  );

  // Walk later pages while a direct link or reload waits on an item.
  const wantedStaffId = layers
    .map((layer) =>
      layer.kind === "staff-detail" ||
      layer.kind === "staff-edit" ||
      layer.kind === "staff-devices"
        ? layer.id
        : null,
    )
    .find((id) => id !== null);
  useEffect(() => {
    if (!wantedStaffId) return;
    if (people.some((person) => person.id === wantedStaffId)) return;
    if (
      staff.hasNextPage &&
      !staff.isFetchingNextPage &&
      !staff.isFetchNextPageError
    )
      void staff.fetchNextPage();
  }, [wantedStaffId, people, staff]);

  // A layer whose subject vanished (or failed to load) is dropped with a note.
  useLayoutEffect(() => {
    let cut = layers.length;
    let message = "";
    layers.forEach((layer, index) => {
      if (cut !== layers.length) return;
      if (
        (layer.kind === "staff-detail" ||
          layer.kind === "staff-edit" ||
          layer.kind === "staff-devices") &&
        staffSettled &&
        !people.some((person) => person.id === layer.id)
      ) {
        cut = index;
        message = "That staff account isn't available anymore.";
      } else if (
        layer.kind === "role-edit" &&
        !roles.isPending &&
        (!roles.data || !roles.data.roles.some((role) => role.id === layer.id))
      ) {
        cut = index;
        message = "That work role isn't available anymore.";
      }
    });
    if (cut >= layers.length) return;
    toastError(message);
    popTaskTo(cut);
  }, [layers, staffSettled, people, roles.isPending, roles.data, popTaskTo]);

  const devices = useInfiniteQuery({
    queryKey: [...base, "staff-devices", devicesTarget],
    enabled: isOwner && devicesTarget !== null,
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      api<StaffDevicesQueryPage>(
        `/auth/staff/${encodeURIComponent(devicesTarget ?? "")}/devices${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });

  // Hydrate the staff draft when an edit opens from a direct link.
  const staffLayerId =
    staffLayer?.kind === "staff-edit" ? staffLayer.id : undefined;
  // Track which edit target the draft belongs to, so a direct link or reload
  // fills the form before it renders instead of flashing empty values.
  const [hydratedId, setHydratedId] = useState<string | null>(null);
  useEffect(() => {
    if (staffLayerId === undefined) {
      setHydratedId(null);
      return;
    }
    if (hydratedId === staffLayerId) return;
    const person = people.find((item) => item.id === staffLayerId);
    if (person) {
      setDraft(staffDraftFrom(person));
      setHydratedId(staffLayerId);
    }
  }, [staffLayerId, hydratedId, people]);

  // --- Owner security actions ----------------------------------------------
  const mutation = useMutation({
    mutationFn: (action: OwnerSecurityAction) =>
      api(action.path, { method: action.method, body: action.body }),
    retry: false,
    networkMode: "always",
  });

  const execute: ExecuteOwnerSecurityAction = async (action) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await mutation.mutateAsync(action);
      action.done?.(result);
      await queryClient.invalidateQueries({
        queryKey: ["owner-security", userId],
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === "recent_totp_required") {
        setProofAction(action);
        setCode("");
        setProofError("");
      } else {
        if (action.failed) action.failed(err);
        else setError(friendlyError(err));
        if (err instanceof ApiError && err.code === "operation_conflict")
          await queryClient.invalidateQueries({
            queryKey: [...base, "work-roles"],
          });
      }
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

  const patchDraft = useCallback(
    (patch: Partial<StaffDraft>) =>
      setDraft((current) => ({ ...current, ...patch })),
    [],
  );

  const submitStaff = (event: FormEvent) => {
    event.preventDefault();
    const current = staffLayer?.kind === "staff-edit" ? staffLayer : null;
    if (
      !draft.name.trim() ||
      !draft.phone.trim() ||
      !draft.username.trim() ||
      !draft.workRoleId
    ) {
      setError("Enter a name, username, mobile number and work role.");
      return;
    }
    const index = current ? layers.indexOf(current) : layers.length - 1;
    void execute({
      path: current
        ? `/auth/staff/${encodeURIComponent(current.id)}`
        : "/auth/staff",
      method: current ? "PATCH" : "POST",
      body: {
        name: draft.name.trim(),
        phone: draft.phone.trim(),
        username: draft.username.trim(),
        email: draft.email.trim() || null,
        workRoleId: draft.workRoleId,
      },
      done: () => {
        setDraft(emptyStaffDraft());
        setHydratedId(null);
        popTaskTo(Math.max(index, 0));
      },
    });
  };

  const persistRole = (
    input: WorkRoleInput,
    role: WorkRole | null,
    fromPage: boolean,
  ) => {
    void execute({
      path: role ? `/auth/work-roles/${role.id}` : "/auth/work-roles",
      method: role ? "PATCH" : "POST",
      body: role ? { ...input, version: role.version } : input,
      done: (result) => {
        const saved = roleResult(result);
        queryClient.setQueryData<{ roles: WorkRole[] }>(
          [...base, "work-roles"],
          (previous) => ({
            roles: [
              ...(previous?.roles ?? []).filter((item) => item.id !== saved.id),
              saved,
            ],
          }),
        );
        if (!role) {
          const staffUnder = layersRef.current.some(
            (layer) =>
              layer.kind === "staff-new" || layer.kind === "staff-edit",
          );
          if (staffUnder) setDraft((d) => ({ ...d, workRoleId: saved.id }));
        }
        if (fromPage && roleLayer)
          popTaskTo(layersRef.current.indexOf(roleLayer));
      },
    });
  };

  const chooseAllWork = () => {
    const existing = roles.data?.roles.find((role) => role.allWorkPermissions);
    if (existing) {
      patchDraft({ workRoleId: existing.id });
      return;
    }
    const used = new Set(
      roles.data?.roles.map((role) => role.name.toLowerCase()) ?? [],
    );
    let allName = "All work permissions";
    let suffix = 2;
    while (used.has(allName.toLowerCase()))
      allName = `All work permissions (${suffix++})`;
    persistRole(
      { name: allName, permissions: [], allWorkPermissions: true },
      null,
      false,
    );
  };

  const onPickRole = (value: string) => {
    setError("");
    if (value === "__add_role") pushTask({ kind: "role-new" });
    else if (value === "__all_work") chooseAllWork();
    else patchDraft({ workRoleId: value });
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

  const resetAccess = async (person: StaffAccount) => {
    if (
      !(await confirm({
        title: `Reset ${person.name}'s access?`,
        description:
          "Sign them out everywhere and invalidate pending codes. Account status stays unchanged; a disabled account stays disabled.",
        confirmLabel: "Reset access",
        destructive: true,
      }))
    )
      return;
    void execute({
      path: `/auth/staff/${encodeURIComponent(person.id)}/reset-access`,
      method: "POST",
    });
  };

  const revokeStaffDevice = async (
    person: StaffAccount,
    device: StaffDevice,
  ) => {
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

  const openStaffForm = (person: StaffAccount | null) => {
    setError("");
    if (person) {
      setDraft(staffDraftFrom(person));
      setHydratedId(person.id);
    } else {
      setDraft(emptyStaffDraft());
      setHydratedId(null);
    }
    pushTask(
      person ? { kind: "staff-edit", id: person.id } : { kind: "staff-new" },
    );
  };

  // --- Render ----------------------------------------------------------------
  if (!user) return null;
  const roleLabel =
    user.role === "super_admin"
      ? "Owner"
      : (user.workRole?.name ?? "No work role");

  async function signOut() {
    setBusy(true);
    setSigningOut(true);
    try {
      await logout();
      navigate("/auth", { replace: true });
    } catch (err) {
      toastError("Could not sign out", friendlyError(err));
    } finally {
      setBusy(false);
      setSigningOut(false);
    }
  }

  return (
    <div ref={rootRef}>
      {(renderIndex ?? ((index: ReactNode) => index))(
        <div
          hidden={hostOpen}
          inert={hostOpen}
          className="security-index flex flex-col gap-(--space-section)"
        >
          <section
            id="setting-account"
            className="settings-section"
            aria-labelledby="security-access-heading"
          >
            <div className="settings-section-heading">
              <h2
                id="security-access-heading"
                className="settings-section-title"
              >
                Account
              </h2>
            </div>
            <div className="settings-list">
              <div className="settings-list-row">
                <div className="settings-list-main">
                  <p className="settings-list-title">
                    Your access: {roleLabel}
                  </p>
                </div>
              </div>
              {user.role === "super_admin" && (
                <div className="settings-list-row">
                  <div className="settings-list-main">
                    <p className="settings-list-title">Authenticator</p>
                    <p className="settings-list-meta">
                      Set up a new authenticator app using a recovery code from
                      your private Telegram chat.
                    </p>
                  </div>
                  <Button
                    render={<Link to="/auth?mode=owner-setup" />}
                    nativeButton={false}
                    variant="outline"
                    size="sm"
                  >
                    Replace authenticator
                  </Button>
                </div>
              )}
            </div>
          </section>
          <div id="setting-sign-out" className="settings-sign-out">
            <LoadingButton
              variant="outline"
              loading={signingOut}
              disabled={busy || signingOut}
              onClick={() => void signOut()}
            >
              <LogOut aria-hidden />
              Sign out
            </LoadingButton>
          </div>
          {error && <ScreenNotice tone="error">{error}</ScreenNotice>}
          {user.role === "super_admin" && (
            <>
              <div id="setting-staff-codes">
                <StaffLoginCodes />
              </div>
              <StaffSections
                roles={roles}
                staff={staff}
                busy={busy}
                onAddStaff={() => openStaffForm(null)}
                onOpenStaff={(person) => {
                  setError("");
                  pushTask({ kind: "staff-detail", id: person.id });
                }}
                onAddRole={() => {
                  setError("");
                  pushTask({ kind: "role-new" });
                }}
                onEditRole={(role) => {
                  setError("");
                  pushTask({ kind: "role-edit", id: role.id });
                }}
              />
              <TelegramAdminsPanel
                ownerId={userId}
                permissionVersion={permissionVersion}
                busy={busy}
                execute={execute}
              />
              <ManagementEventsPanel
                ownerId={userId}
                permissionVersion={permissionVersion}
                currentActorId={userId}
                currentActorName={user.name}
              />
            </>
          )}
        </div>,
      )}
      {layers.map((layer, index) => {
        const top = index === layers.length - 1;
        const key = layer.kind + ("id" in layer ? `:${layer.id}` : "");
        const layerProps = {
          hidden: !top,
          inert: !top,
          "data-work-layer": index,
          className: "work-page-layer",
        };
        if (layer.kind === "staff-detail") {
          const person = people.find((item) => item.id === layer.id) ?? null;
          return (
            <div key={key} {...layerProps}>
              <StaffDetailPage
                person={person}
                busy={busy}
                error={error}
                onBack={() => popTaskTo(index)}
                onEdit={openStaffForm}
                onToggleStatus={changeStatus}
                onDevices={(selected) => {
                  setError("");
                  pushTask({ kind: "staff-devices", id: selected.id });
                }}
                onReset={resetAccess}
              />
            </div>
          );
        }
        if (layer.kind === "staff-new" || layer.kind === "staff-edit") {
          const editing =
            layer.kind === "staff-edit"
              ? (people.find((person) => person.id === layer.id) ?? null)
              : null;
          const loading =
            layer.kind === "staff-edit" && hydratedId !== layer.id;
          return (
            <div key={key} {...layerProps}>
              <StaffFormPage
                editing={editing}
                loading={loading}
                draft={draft}
                onDraftChange={patchDraft}
                roles={roles}
                busy={busy}
                error={error}
                onBack={() => popTaskTo(index)}
                onSubmit={submitStaff}
                onPickRole={onPickRole}
              />
            </div>
          );
        }
        if (layer.kind === "role-new" || layer.kind === "role-edit") {
          const role =
            layer.kind === "role-edit"
              ? (roles.data?.roles.find((item) => item.id === layer.id) ?? null)
              : null;
          const loadingRole = layer.kind === "role-edit" && !role;
          return (
            <div key={key} {...layerProps}>
              <WorkRolePage
                role={role}
                loading={loadingRole}
                busy={busy}
                error={error}
                onBack={() => popTaskTo(index)}
                onSave={(input, current) => persistRole(input, current, true)}
              />
            </div>
          );
        }
        const person = people.find((item) => item.id === layer.id) ?? null;
        return (
          <div key={key} {...layerProps}>
            <StaffDevicesPage
              person={person}
              devices={devices}
              busy={busy}
              error={error}
              onBack={() => popTaskTo(index)}
              onRevoke={(owner, device) =>
                void revokeStaffDevice(owner, device)
              }
            />
          </div>
        );
      })}
      <Dialog
        open={!!proofAction}
        onOpenChange={(open) => {
          if (!open && !busy) closeProof();
        }}
      >
        <DialogContent
          presentation="form"
          className="ui-compact-dialog"
          showCloseButton={!phone}
          // The code is the only field, so start there and never on the
          // bar's Cancel.
          initialFocus={proofInputRef}
        >
          {phone ? (
            <SheetTopBar
              title="Confirm with authenticator"
              back={{
                label: "Cancel",
                onClick: () => closeProof(),
                disabled: busy,
              }}
              action={{
                label: "Confirm",
                form: proofFormId,
                loading: busy,
              }}
            />
          ) : (
            <DialogHeader>
              <DialogTitle>Confirm with authenticator</DialogTitle>
              <DialogDescription>
                Enter your current authenticator code to complete the requested
                change.
              </DialogDescription>
            </DialogHeader>
          )}
          <form
            id={proofFormId}
            onSubmit={(event) => void prove(event)}
            className="flex flex-col gap-3"
          >
            {phone && (
              <DialogDescription>
                Enter your current authenticator code to complete the requested
                change.
              </DialogDescription>
            )}
            <Field>
              <FieldLabel htmlFor="owner-proof">Authenticator code</FieldLabel>
              <CodeInput
                ref={proofInputRef}
                id="owner-proof"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                disabled={busy}
                aria-invalid={Boolean(proofError)}
                aria-describedby={proofError ? "owner-proof-error" : undefined}
              />
            </Field>
            {proofError && (
              <FieldError id="owner-proof-error">{proofError}</FieldError>
            )}
            {!phone && (
              <DialogFooter>
                <LoadingButton type="submit" loading={busy}>
                  Confirm
                </LoadingButton>
              </DialogFooter>
            )}
          </form>
        </DialogContent>
      </Dialog>
      {dialog}
    </div>
  );
}
