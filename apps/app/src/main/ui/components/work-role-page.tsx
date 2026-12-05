import { useMemo, useEffect, useRef, useState, type FormEvent } from "react";
import {
  WORK_ROLE_PERMISSION_CATALOG,
  type WorkPermission,
} from "@kataria-syntex/shared/work-role-core";
import type { WorkRole, WorkRoleInput } from "@kataria-syntex/shared/work-role";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { LoadingButton } from "./loading-button";
import { ScreenNotice } from "./screen-notice";
import { WorkLayerSkeleton } from "./work-layer-skeleton";
import { WorkPage } from "./work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { Checkbox } from "@/ui/components/ui/checkbox";

type PermissionGroup = "stock" | "orders" | "packing" | "masters";

const permissionGroupOrder: readonly PermissionGroup[] = [
  "stock",
  "orders",
  "packing",
  "masters",
];

const permissionGroupTitles: Record<PermissionGroup, string> = {
  stock: "Stock and job work",
  orders: "Orders",
  packing: "Packing, challans and PVC tubes",
  masters: "Masters and recovery",
};

/**
 * Every permission names one group and one plain label, so a new permission
 * cannot ship without both. Labels follow the navigation and say what the
 * permission allows beyond viewing.
 */
const permissionDetails: Record<
  WorkPermission,
  { group: PermissionGroup; label: string }
> = {
  "stock.view": { group: "stock", label: "View stock and registers" },
  "receipts.manage": {
    group: "stock",
    label: "Add and edit raw material receipts",
  },
  "job_work.manage": { group: "stock", label: "Send and receive job work" },
  "job_work.settle": {
    group: "stock",
    label: "Settle job-work shortages and extra yarn",
  },
  "orders.view": { group: "orders", label: "View orders" },
  "orders.manage": { group: "orders", label: "Add and edit orders" },
  "packing.manage": {
    group: "packing",
    label: "Add and edit packing entries",
  },
  "challans.manage": { group: "packing", label: "Add and edit challans" },
  "pvc.manage": { group: "packing", label: "Add and edit PVC tube items" },
  "masters.manage": {
    group: "masters",
    label: "Manage masters and color recipes",
  },
  "history.restore": {
    group: "masters",
    label: "Restore deleted records and older versions",
  },
};

const permissionGroups = permissionGroupOrder.map((group) => ({
  group,
  title: permissionGroupTitles[group],
  permissions: WORK_ROLE_PERMISSION_CATALOG.filter(
    (permission) => permissionDetails[permission].group === group,
  ),
}));

/**
 * The field area mounts once the edit target resolves, so its local draft
 * starts from the role's saved values instead of guessing at first paint.
 */
function RoleForm({
  role,
  busy,
  error,
  onBack,
  onSave,
}: {
  role: WorkRole | null;
  busy: boolean;
  error: string;
  onBack: () => void;
  onSave: (input: WorkRoleInput, role: WorkRole | null) => void;
}) {
  const [name, setName] = useState(role?.name ?? "");
  const [all, setAll] = useState(role?.allWorkPermissions ?? false);
  const [permissions, setPermissions] = useState<WorkPermission[]>(
    role?.permissions ?? [],
  );
  const selectedPermissions = all
    ? WORK_ROLE_PERMISSION_CATALOG
    : WORK_ROLE_PERMISSION_CATALOG.filter((permission) =>
        permissions.includes(permission),
      );
  const snapshot = useMemo(
    () => JSON.stringify([name, all, selectedPermissions]),
    [name, all, selectedPermissions],
  );
  const [baseline] = useState(snapshot);
  const { requestBack: confirmBack, dialog } = useDiscardGuard(
    snapshot !== baseline,
    onBack,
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
  function submit(event: FormEvent) {
    event.preventDefault();
    onSave(
      {
        name: name.trim(),
        permissions: all ? [...WORK_ROLE_PERMISSION_CATALOG] : permissions,
        allWorkPermissions: all,
      },
      role,
    );
  }
  return (
    <WorkPage
      id="work-role"
      width="form"
      title={role ? "Edit work role" : "Add work role"}
      onBack={requestBack}
      backDisabled={busy}
    >
      {dialog}
      <form onSubmit={submit} className="work-page-form w-full">
        {error && (
          <div ref={noticeRef}>
            <ScreenNotice tone="error">{error}</ScreenNotice>
          </div>
        )}
        <Field>
          <FieldLabel htmlFor="work-role-name" required>
            Role name
          </FieldLabel>
          <Input
            id="work-role-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            required
            disabled={busy}
          />
        </Field>
        <fieldset className="min-w-0">
          <legend className="mb-(--space-stack) text-(length:--text-body) leading-snug font-medium">
            Work permissions
            <span className="ms-(--space-inline) text-(length:--text-dense) font-normal text-muted-foreground tabular-nums">
              {selectedPermissions.length} of{" "}
              {WORK_ROLE_PERMISSION_CATALOG.length} selected
            </span>
          </legend>
          <div className="ui-surface flex flex-col gap-(--space-inline)">
            <label className="work-role-permission font-medium">
              <Checkbox
                checked={all}
                onChange={(event) => setAll(event.target.checked)}
                disabled={busy}
              />
              All work permissions
            </label>
            {permissionGroups.map((group) => (
              <fieldset key={group.group} className="work-role-group">
                <legend className="work-role-group-title">{group.title}</legend>
                <div className="flex flex-col gap-1">
                  {group.permissions.map((permission) => (
                    <label key={permission} className="work-role-permission">
                      <Checkbox
                        checked={all || permissions.includes(permission)}
                        disabled={busy || all}
                        onChange={(event) =>
                          setPermissions((current) =>
                            event.target.checked
                              ? [...current, permission]
                              : current.filter((value) => value !== permission),
                          )
                        }
                      />
                      {permissionDetails[permission].label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </fieldset>
        <div className="work-page-actions">
          <LoadingButton type="submit" loading={busy}>
            {role ? "Save changes" : "Add work role"}
          </LoadingButton>
        </div>
      </form>
    </WorkPage>
  );
}

/**
 * The dedicated work page for adding or editing a work role. Changes apply
 * to everyone assigned the role; staff stay signed in. Back
 * leave the page; the primary save sits at the end of the form.
 */
export function WorkRolePage({
  role,
  loading,
  busy,
  error,
  onBack,
  onSave,
}: {
  role: WorkRole | null;
  /** The edit target is requested but the roles list has not resolved it yet. */
  loading?: boolean;
  /** Kept blocked during a pending or uncertain save and while proof runs. */
  busy: boolean;
  error: string;
  onBack: () => void;
  onSave: (input: WorkRoleInput, role: WorkRole | null) => void;
}) {
  usePendingSaveGuard(busy);
  if (loading) {
    // The loading layer only waits for an edit target, so the real page
    // heading and save action are already known.
    return (
      <WorkLayerSkeleton
        width="form"
        title="Edit work role"
        actionLabel="Save changes"
        onBack={() => {
          if (!busy) onBack();
        }}
      />
    );
  }
  return (
    <RoleForm
      key={role?.id ?? "new"}
      role={role}
      busy={busy}
      error={error}
      onBack={onBack}
      onSave={onSave}
    />
  );
}
