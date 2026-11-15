import { canWork, type WorkPermission } from "@kataria-syntex/shared";
import { useAuth, type RawCreateSaveContext } from "@kataria-syntex/app-core";
import { useMasters } from "@/store/masters";

export function readWorkerSaveContext(): RawCreateSaveContext | null {
  return readWorkerActionContext("job_work.manage");
}
export function readWorkerActionContext(
  permission: WorkPermission,
): RawCreateSaveContext | null {
  const auth = useAuth.getState();
  const companyId = useMasters.getState().activeCompanyId;
  if (
    auth.status !== "authed" ||
    !auth.user ||
    !companyId ||
    !canWork(auth.user, permission)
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
