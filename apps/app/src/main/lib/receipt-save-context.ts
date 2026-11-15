import { canWork } from "@kataria-syntex/shared";
import { useAuth, type RawCreateSaveContext } from "@kataria-syntex/app-core";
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
