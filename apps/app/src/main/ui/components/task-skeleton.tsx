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
  OrderDetailsSkeleton,
  UserDetailsSkeleton,
  UserFormSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { readChallanHandoff } from "@/ui/lib/challan-handoff";
import { WORK_LAYER_PARAM } from "@/ui/lib/work-layer-param";

type Scope = { account: string | null; companyId: string | null; id: string };

/** A record the query cache already holds: its own read, or a list that has it. */
function cachedRecord<T>(
  detail: (account: string, companyId: string) => T | undefined,
  lists: (account: string, companyId: string) => (T | undefined)[],
  { account, companyId, id }: Scope,
): T | null {
  if (!account || !companyId || !id) return null;
  return (
    detail(account, companyId) ??
    lists(account, companyId).find((record) => record !== undefined) ??
    null
  );
}

/** Every page of every cached list under this key. */
const cachedPages = <Page,>(queryKey: readonly unknown[]): Page[] =>
  appQueryClient
    .getQueriesData<{ pages?: Page[] }>({ queryKey })
    .flatMap(([, data]) => data?.pages ?? []);

function cachedOrderTitle(scope: Scope, editing: boolean): string | undefined {
  const order = cachedRecord<Pick<OrderRecord, "orderNo" | "partyName">>(
    (account, companyId) =>
      appQueryClient.getQueryData<OrderRecord>([
        "orders",
        account,
        companyId,
        "detail",
        scope.id,
      ]),
    (account, companyId) => [
      ...cachedPages<{ orders: OrderRecord[] }>([
        "orders",
        account,
        companyId,
        "list",
      ]).map((page) => page.orders.find((item) => item.id === scope.id)),
      ...cachedPages<{ rows: OrderRowItem[] }>([
        "orders",
        account,
        companyId,
        "rows",
      ]).map((page) => page.rows.find((item) => item.id === scope.id)),
    ],
    scope,
  );
  return order
    ? slashTitle(order.orderNo, editing ? "Edit" : order.partyName)
    : undefined;
}

const cachedDraft = (scope: Scope) =>
  cachedRecord<ChallanDraftRecord>(
    (account, companyId) =>
      appQueryClient.getQueryData<{ draft: ChallanDraftRecord }>([
        "operations",
        account,
        companyId,
        "challan",
        "draft",
        scope.id,
      ])?.draft,
    (account, companyId) =>
      appQueryClient
        .getQueriesData<{ drafts: ChallanDraftRecord[] }>({
          queryKey: ["operations", account, companyId, "challan", "drafts"],
        })
        .map(([, data]) => data?.drafts.find((item) => item.id === scope.id)),
    scope,
  );

/** The challan register holds challans and job work sends in one list. */
const listedChallans = (account: string, companyId: string) =>
  cachedPages<{ records: ChallanRegisterRecord[] }>([
    "operations",
    account,
    companyId,
    "challan",
    "list",
  ]).flatMap((page) => page.records);

const cachedChallan = (scope: Scope) =>
  cachedRecord<ChallanRecord>(
    (account, companyId) =>
      appQueryClient.getQueryData<{ record: ChallanRecord }>([
        "operations",
        account,
        companyId,
        "challan",
        scope.id,
      ])?.record,
    (account, companyId) => [
      listedChallans(account, companyId)
        .filter((item) => item.kind === "challan")
        .find((item) => item.id === scope.id),
    ],
    scope,
  );

const cachedJobWork = (scope: Scope) =>
  cachedRecord<JobWorkRecord>(
    (account, companyId) =>
      appQueryClient.getQueryData<{ record: JobWorkRecord }>([
        "job-work-flow",
        account,
        companyId,
        "record",
        scope.id,
      ])?.record,
    (account, companyId) => [
      listedChallans(account, companyId)
        .filter((item) => item.kind === "job_work")
        .find((item) => item.id === scope.id),
    ],
    scope,
  );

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
  const scope = { account, companyId, id: taskId };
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
    const title = cachedOrderTitle(scope, editing);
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
      return over(<OrderDetailsSkeleton title={title} onBack={onBack} />);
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
      const draft = cachedDraft(scope);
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
      const record = cachedJobWork(scope);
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
      const record = cachedChallan(scope);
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
      const record = cachedJobWork(scope);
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
      const record = cachedChallan(scope);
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
