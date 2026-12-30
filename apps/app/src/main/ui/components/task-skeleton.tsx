import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ChallanTypeFormSkeleton,
  ChallanTypesSkeleton,
  FormLayerSkeleton,
  OrderDetailsWindowSkeleton,
  WorkLayerSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { useWideLayout } from "@/ui/hooks/use-form-factor";
import { WORK_LAYER_PARAM } from "@/ui/lib/work-layer-param";

/**
 * A page task named in the address (`?task=`) opens over its register, so its
 * loading frame is the task's own page from the first paint, never the
 * register first and the task a moment later. Null when the task shows as a
 * dialog over the register, or there is none.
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
  const kind = task.split(",").at(-1)?.split(":")[0] ?? "";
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
    if (kind === "new" || editing)
      return (
        <FormLayerSkeleton
          form="order"
          title={editing ? undefined : "New order"}
          editing={editing}
          onBack={onBack}
        />
      );
    if (kind === "detail")
      return over(
        wide ? (
          <OrderDetailsWindowSkeleton />
        ) : (
          <WorkLayerSkeleton actionLabel="Edit order" onBack={onBack} />
        ),
      );
  }
  if (route === "/challans" || route === "/job-work") {
    if (kind === "types") return over(<ChallanTypesSkeleton onBack={onBack} />);
    if (kind === "type-new" || kind === "type")
      return over(
        <ChallanTypeFormSkeleton editing={kind === "type"} onBack={onBack} />,
      );
    const jobWork =
      route === "/job-work" ||
      kind === "job-edit" ||
      (kind === "new" && params.get("type") === "job_work");
    if (kind === "new" || kind === "draft" || editing || kind === "job-edit")
      return (
        <FormLayerSkeleton
          form={jobWork ? "jobWork" : "challan"}
          title={
            kind === "new"
              ? "New challan"
              : kind === "draft"
                ? "Edit challan draft"
                : undefined
          }
          editing={editing || kind === "job-edit"}
          onBack={onBack}
        />
      );
    if (kind === "view" || kind === "job")
      return over(<WorkLayerSkeleton hasDescription onBack={onBack} />);
  }
  return page;
}
