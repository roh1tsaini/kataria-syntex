import { slashTitle } from "@/ui/components/heading-text";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import type {
  ChallanDraftRecord,
  ChallanRecord,
  ChallanRegisterRecord,
} from "@kataria-syntex/shared/challan";
import type { ChallanType } from "@kataria-syntex/shared/challan-core";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import type {
  JobWorkRecord,
  OrderRowItem,
} from "@kataria-syntex/shared/job-work-flow";
import { MASTER_LISTS } from "@kataria-syntex/shared/master-kinds";
import { masterKindSchema } from "@kataria-syntex/shared/masters";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import {
  cachedChallanType,
  preferredChallanKind,
  workFormForChallanType,
} from "@/lib/challan-types";
import { appQueryClient, registerAccountKey } from "@/lib/query";
import { useMasters } from "@/store/masters";
import { ChallanPaperSkeleton } from "@/ui/components/challan-paper-skeleton";
import {
  ChallanTypeDetailsSkeleton,
  ChallanTypeFormSkeleton,
  ChallanTypesSkeleton,
  ColorRecipeDetailsSkeleton,
  ColorRecipeFormSkeleton,
  OrderSettingsSkeleton,
  FormLayerSkeleton,
  JobWorkDetailsSkeleton,
  MasterDetailsSkeleton,
  MasterFormSkeleton,
  OrderDetailsPhoneSkeleton,
  OrderDetailsWindowSkeleton,
  UserDetailsSkeleton,
  UserFormSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { readChallanHandoff } from "@/ui/lib/challan-handoff";
import { WORK_LAYER_PARAM } from "@/ui/lib/work-layer-param";

function cachedOrderTitle(
  account: string | null,
  companyId: string | null,
  id: string,
  editing: boolean,
): string | undefined {
  if (!account || !companyId || !id) return undefined;
  const detail = appQueryClient.getQueryData<OrderRecord>([
    "orders",
    account,
    companyId,
    "detail",
    id,
  ]);
  if (detail) {
    return editing
      ? slashTitle(detail.orderNo, "Edit")
      : slashTitle(detail.orderNo, detail.partyName);
  }
  const listEntries = appQueryClient.getQueriesData<{
    pages?: { orders: OrderRecord[] }[];
  }>({ queryKey: ["orders", account, companyId, "list"] });
  for (const [, data] of listEntries) {
    for (const page of data?.pages ?? []) {
      const order = page.orders.find((item) => item.id === id);
      if (order) {
        return editing
          ? slashTitle(order.orderNo, "Edit")
          : slashTitle(order.orderNo, order.partyName);
      }
    }
  }
  const rowEntries = appQueryClient.getQueriesData<{
    pages?: { rows: OrderRowItem[] }[];
  }>({ queryKey: ["orders", account, companyId, "rows"] });
  for (const [, data] of rowEntries) {
    for (const page of data?.pages ?? []) {
      const row = page.rows.find((item) => item.id === id);
      if (row) {
        return editing
          ? slashTitle(row.orderNo, "Edit")
          : slashTitle(row.orderNo, row.partyName);
      }
    }
  }
  return undefined;
}

function cachedDraft(
  account: string | null,
  companyId: string | null,
  id: string,
): ChallanDraftRecord | null {
  if (!account || !companyId || !id) return null;
  const detail = appQueryClient.getQueryData<{ draft: ChallanDraftRecord }>([
    "operations",
    account,
    companyId,
    "challan",
    "draft",
    id,
  ]);
  if (detail?.draft) return detail.draft;
  const listEntries = appQueryClient.getQueriesData<{
    drafts: ChallanDraftRecord[];
  }>({ queryKey: ["operations", account, companyId, "challan", "drafts"] });
  for (const [, data] of listEntries) {
    const found = data?.drafts.find((item) => item.id === id);
    if (found) return found;
  }
  return null;
}

function cachedChallan(
  account: string | null,
  companyId: string | null,
  id: string,
): ChallanRecord | null {
  if (!account || !companyId || !id) return null;
  const detail = appQueryClient.getQueryData<{ record: ChallanRecord }>([
    "operations",
    account,
    companyId,
    "challan",
    id,
  ]);
  if (detail?.record) return detail.record;
  const listEntries = appQueryClient.getQueriesData<{
    pages?: { records: ChallanRegisterRecord[] }[];
  }>({ queryKey: ["operations", account, companyId, "challan", "list"] });
  for (const [, data] of listEntries) {
    for (const page of data?.pages ?? []) {
      const found = page.records.find(
        (item) => item.kind === "challan" && item.id === id,
      );
      if (found && found.kind === "challan") return found;
    }
  }
  return null;
}

function cachedJobWork(
  account: string | null,
  companyId: string | null,
  id: string,
): JobWorkRecord | null {
  if (!account || !companyId || !id) return null;
  const detail = appQueryClient.getQueryData<{ record: JobWorkRecord }>([
    "job-work-flow",
    account,
    companyId,
    "record",
    id,
  ]);
  if (detail?.record) return detail.record;
  const listEntries = appQueryClient.getQueriesData<{
    pages?: { records: ChallanRegisterRecord[] }[];
  }>({ queryKey: ["operations", account, companyId, "challan", "list"] });
  for (const [, data] of listEntries) {
    for (const page of data?.pages ?? []) {
      const found = page.records.find(
        (item) => item.kind === "job_work" && item.id === id,
      );
      if (found && found.kind === "job_work") return found;
    }
  }
  return null;
}

/**
 * A page task named in the address (`?task=`) opens over its register, so its
 * loading frame is the task's own page from the first paint, never the
 * register first and the task a moment later.
 */
export function TaskSkeleton({
  route,
  task,
  page,
}: {
  route: string;
  task: string;
  /** The register the task opens over. */
  page: ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const wide = useWideLayout();
  const account = useAuth((state) => registerAccountKey(state.user));
  const companyId = useMasters((state) => state.activeCompanyId);
  const topTask = task.split(",").at(-1) ?? "";
  const colonAt = topTask.indexOf(":");
  const kind = colonAt === -1 ? topTask : topTask.slice(0, colonAt);
  const taskId = colonAt === -1 ? "" : topTask.slice(colonAt + 1);
  const onBack = () =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete(WORK_LAYER_PARAM);
        return next;
      },
      { replace: true },
    );
  const editing = kind === "edit";
  // A window's loading frame stands over the page it opens on.
  const over = (frame: ReactNode) =>
    wide ? (
      <>
        {page}
        {frame}
      </>
    ) : (
      frame
    );
  if (route === "/orders") {
    const title = cachedOrderTitle(account, companyId, taskId, editing);
    if (kind === "new")
      return (
        <FormLayerSkeleton form="order" title="New order" onBack={onBack} />
      );
    if (editing)
      return over(
        <FormLayerSkeleton
          form="order"
          title={title}
          editing
          onBack={onBack}
        />,
      );
    if (kind === "detail")
      return over(
        wide ? (
          <OrderDetailsWindowSkeleton title={title} />
        ) : (
          <OrderDetailsPhoneSkeleton title={title} onBack={onBack} />
        ),
      );
    if (kind === "settings")
      return over(<OrderSettingsSkeleton onBack={onBack} />);
  }
  if (route === "/challans" || route === "/job-work") {
    if (kind === "types") return over(<ChallanTypesSkeleton onBack={onBack} />);
    if (kind === "type-new" || kind === "type-edit")
      return over(
        <ChallanTypeFormSkeleton
          editing={kind === "type-edit"}
          onBack={onBack}
        />,
      );
    if (kind === "type")
      return over(<ChallanTypeDetailsSkeleton onBack={onBack} />);
    if (kind === "new") {
      const handoff = readChallanHandoff(params);
      const customParam = params.get("type") === "custom" ? "custom" : null;
      const requestedUse: ChallanType | null =
        route === "/job-work"
          ? "job_work"
          : (customParam ?? handoff?.use ?? null);
      const cached = cachedChallanType(account, companyId, requestedUse);
      const challanKind =
        requestedUse ??
        cached?.challanType ??
        preferredChallanKind(companyId, null);
      const nextNumber =
        cached && (!requestedUse || cached.challanType === requestedUse)
          ? cached.nextChallanNo
          : undefined;
      return (
        <FormLayerSkeleton
          form={workFormForChallanType(challanKind)}
          title="New challan"
          nextNumber={nextNumber}
          onBack={onBack}
        />
      );
    }
    if (kind === "draft") {
      const draft = cachedDraft(account, companyId, taskId);
      const isJobWork = draft?.challanType === "job_work";
      return (
        <FormLayerSkeleton
          form={workFormForChallanType(draft?.challanType)}
          noChallan={Boolean(isJobWork && !draft?.makeChallan)}
          title={isJobWork ? "Edit job work draft" : "Edit challan draft"}
          onBack={onBack}
        />
      );
    }
    if (kind === "job-edit" || (route === "/job-work" && editing)) {
      const record = cachedJobWork(account, companyId, taskId);
      const title = record
        ? record.challanNo
          ? slashTitle(record.challanNo, "Edit")
          : "Edit job work"
        : undefined;
      return (
        <FormLayerSkeleton
          form="jobWork"
          noChallan={record ? !record.makeChallan : false}
          title={title}
          editing
          onBack={onBack}
        />
      );
    }
    if (editing) {
      const record = cachedChallan(account, companyId, taskId);
      return (
        <FormLayerSkeleton
          form={workFormForChallanType(record?.challanType)}
          title={record ? slashTitle(record.challanNo, "Edit") : undefined}
          record={record ?? undefined}
          editing
          onBack={onBack}
        />
      );
    }
    if (kind === "job" || (route === "/job-work" && kind === "view")) {
      const record = cachedJobWork(account, companyId, taskId);
      const title = record
        ? slashTitle(
            record.makeChallan && record.challanNo
              ? record.challanNo
              : NO_CHALLAN_LABEL,
            record.jobWorkerName,
          )
        : "Job work";
      if (route === "/challans" && record?.makeChallan !== false)
        return over(
          <ChallanPaperSkeleton
            title={record ? title : undefined}
            jobWork
            onBack={onBack}
          />,
        );
      return over(
        <JobWorkDetailsSkeleton
          title={title}
          makeChallan={record?.makeChallan}
          onBack={onBack}
        />,
      );
    }
    if (kind === "challan")
      return over(<ChallanPaperSkeleton jobWork only onBack={onBack} />);
    if (kind === "view") {
      const record = cachedChallan(account, companyId, taskId);
      return over(
        <ChallanPaperSkeleton
          title={
            record ? slashTitle(record.challanNo, record.partyName) : undefined
          }
          onBack={onBack}
        />,
      );
    }
  }
  if (route === "/masters") {
    const parsedKind = masterKindSchema.safeParse(params.get("list"));
    const masterKind = parsedKind.success ? parsedKind.data : "company";
    const list =
      MASTER_LISTS.find((item) => item.kind === masterKind) ?? MASTER_LISTS[0];
    if (kind === "new" || editing) {
      return over(
        <MasterFormSkeleton
          kind={masterKind}
          editing={editing}
          title={editing ? undefined : `Add ${list.singular}`}
          onBack={onBack}
        />,
      );
    }
    if (kind === "view") {
      return over(<MasterDetailsSkeleton kind={masterKind} onBack={onBack} />);
    }
  }
  if (route === "/color-recipes") {
    if (kind === "new" || editing)
      return over(
        <ColorRecipeFormSkeleton editing={editing} onBack={onBack} />,
      );
    if (kind === "view")
      return over(<ColorRecipeDetailsSkeleton onBack={onBack} />);
  }
  if (route === "/users") {
    if (kind === "new" || editing)
      return over(<UserFormSkeleton editing={editing} onBack={onBack} />);
    if (kind === "view") return over(<UserDetailsSkeleton onBack={onBack} />);
  }
  return page;
}
