import {
  canWork,
  type WorkPermission,
} from "@kataria-syntex/shared/work-role-core";
import type { RawCreateSaveContext } from "@kataria-syntex/app-core/raw-create-save";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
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
