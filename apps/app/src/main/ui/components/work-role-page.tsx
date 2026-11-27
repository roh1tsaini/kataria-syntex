import { useState, type FormEvent } from "react";
import {
  WORK_ROLE_PERMISSION_CATALOG,
  type WorkPermission,
  type WorkRole,
  type WorkRoleInput,
} from "@kataria-syntex/shared";
import { Field, FieldError, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { LoadingButton } from "./loading-button";
import { WorkPage } from "./work-page";
import { useDiscardGuard } from "@/ui/hooks/use-discard-guard";
import { usePendingSaveGuard } from "@/ui/hooks/use-pending-save-guard";
import { Checkbox } from "@/ui/components/ui/checkbox";

const labels: Record<WorkPermission, string> = {
  "stock.view": "View stock",
  "orders.view": "View orders",
  "orders.manage": "Add and edit orders",
  "receipts.manage": "Add and edit receipts",
  "job_work.manage": "Send and receive job work",
  "job_work.settle": "Settle or reopen worker responsibility",
  "masters.manage": "Manage reference lists",
  "packing.manage": "Manage packing",
  "challans.manage": "Manage challans",
  "history.restore": "Restore history and deleted records",
  "pvc.manage": "Manage PVC tubes",
};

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
  const snapshot = JSON.stringify([name, all, selectedPermissions]);
  const [baseline] = useState(snapshot);
  const { requestBack: confirmBack, dialog } = useDiscardGuard(
    snapshot !== baseline,
    onBack,
  );
  const requestBack = () => {
    if (busy) return;
    confirmBack();
  };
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
      description="Choose business work this role can do. Account and security management stay owner-only."
      onBack={requestBack}
      backDisabled={busy}
    >
      {dialog}
      <form onSubmit={submit} className="work-page-form w-full">
        <Field>
          <FieldLabel htmlFor="work-role-name">Role name</FieldLabel>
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
          </legend>
          <div className="ui-surface flex flex-col gap-1">
            <label className="work-role-permission font-medium">
              <Checkbox
                checked={all}
                onChange={(event) => setAll(event.target.checked)}
                disabled={busy}
              />
              All work permissions
            </label>
            <div className="flex flex-col gap-1 border-t border-border pt-1">
              {WORK_ROLE_PERMISSION_CATALOG.map((permission) => (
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
                  {labels[permission]}
                </label>
              ))}
            </div>
          </div>
        </fieldset>
        {error && <FieldError>{error}</FieldError>}
        <div className="work-page-actions">
          <LoadingButton type="submit" loading={busy}>
            {role ? "Save work role" : "Add work role"}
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
    return (
      <WorkPage
        id="work-role"
        width="form"
        title="Edit work role"
        description="Choose business work this role can do. Account and security management stay owner-only."
        onBack={onBack}
        backDisabled={busy || loading}
      >
        <p role="status">Loading role…</p>
      </WorkPage>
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
