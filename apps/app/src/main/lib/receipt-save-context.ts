import { canWork } from "@kataria-syntex/shared/work-role-core";
import type { RawCreateSaveContext } from "@kataria-syntex/app-core/raw-create-save";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import { useMasters } from "@/store/masters";

/** Every receipt intent belongs to one live account, firm and permission version. */
export function readReceiptSaveContext(): RawCreateSaveContext | null {
  const auth = useAuth.getState();
  const companyId = useMasters.getState().activeCompanyId;
  if (
    auth.status !== "authed" ||
    !auth.user ||
    !companyId ||
    !canWork(auth.user, "receipts.manage")
  )
    return null;
  return {
    userId: auth.user.id,
    companyId,
    permissionVersion: auth.user.permissionVersion,
    role: auth.user.role,
    workRoleVersion: auth.user.workRole?.version ?? 0,
  };
}
