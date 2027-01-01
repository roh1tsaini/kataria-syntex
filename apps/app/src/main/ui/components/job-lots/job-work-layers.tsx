/**
 * The job work record pages. Job work opens them for the yarn and Challans for
 * the paper: one record, shown the same way in both places.
 */
import { slashTitle } from "@/ui/components/heading-text";
import { Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type {
  JobWorkLotStateRecord,
  JobWorkRecord,
} from "@kataria-syntex/shared/job-work-flow";
import { jobWorkRecordDetailQuery } from "@/lib/job-work-flow-queries";
import { lazyRoute } from "@/lib/lazy-route";
import { registerAccountKey } from "@/lib/query";
import { ChallanPaperSkeleton } from "@/ui/components/challan-paper-skeleton";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import {
  FormLayerSkeleton,
  JobWorkDetailsSkeleton,
} from "@/ui/components/work-layer-skeleton";
import { WorkPage } from "@/ui/components/work-page";

export const JobWorkForm = lazyRoute(() =>
  import("./job-work-form").then((module) => ({
    default: module.JobWorkForm,
  })),
);
export const JobWorkDetails = lazyRoute(() =>
  import("./job-work-details").then((module) => ({
    default: module.JobWorkDetails,
  })),
);

export const JobWorkPaper = lazyRoute(() =>
  import("./job-work-paper").then((module) => ({
    default: module.JobWorkPaper,
  })),
);

export type JobWorkEditSeed = {
  record: JobWorkRecord;
  lotStates: JobWorkLotStateRecord[];
};

function LayerError({
  title,
  message,
  onBack,
}: {
  title: string;
  message: string;
  onBack: () => void;
}) {
  return (
    <WorkPage id="job-work-error" title={title} onBack={onBack}>
      <ScreenNotice tone="error">{message}</ScreenNotice>
    </WorkPage>
  );
}

export function JobWorkViewLayer({
  companyId,
  recordId,
  title,
  known,
  makeChallan,
  paper = false,
  onBack,
  onEdit,
  onOpenRecord,
  onViewChallan,
}: {
  companyId: string;
  recordId: string;
  title?: string;
  makeChallan?: boolean;
  /** The record as the list holds it. */
  known?: JobWorkRecord;
  /** Opened under Challans, where its paper comes first. */
  paper?: boolean;
  onBack: () => void;
  onEdit: (seed: JobWorkEditSeed) => void;
  onOpenRecord: (recordId: string) => void;
  onViewChallan?: () => void;
}) {
  return (
    <LazyLoadBoundary
      fallback={
        <LayerError
          title="Job work"
          message="This record could not load."
          onBack={onBack}
        />
      }
    >
      <Suspense
        fallback={
          paper && makeChallan !== false ? (
            <ChallanPaperSkeleton title={title} jobWork onBack={onBack} />
          ) : (
            <JobWorkDetailsSkeleton
              title={title ?? "Job work"}
              makeChallan={makeChallan}
              record={known}
              onBack={onBack}
            />
          )
        }
      >
        <JobWorkDetails
          companyId={companyId}
          recordId={recordId}
          known={known}
          paper={paper}
          onBack={onBack}
          onEdit={(record, lotStates) => onEdit({ record, lotStates })}
          onOpenRecord={onOpenRecord}
          onViewChallan={onViewChallan}
          onDeleted={onBack}
        />
      </Suspense>
    </LazyLoadBoundary>
  );
}

/** "View challan" from a job work record. */
export function JobWorkPaperLayer({
  companyId,
  recordId,
  onBack,
}: {
  companyId: string;
  recordId: string;
  onBack: () => void;
}) {
  return (
    <LazyLoadBoundary
      fallback={
        <LayerError
          title="Challan"
          message="This challan could not load."
          onBack={onBack}
        />
      }
    >
      <Suspense
        fallback={<ChallanPaperSkeleton jobWork only onBack={onBack} />}
      >
        <JobWorkPaper
          companyId={companyId}
          recordId={recordId}
          onBack={onBack}
        />
      </Suspense>
    </LazyLoadBoundary>
  );
}

/** Edits a record. `seed` skips the read when the record is already open. */
export function JobWorkEditLayer({
  companyId,
  recordId,
  seed,
  title,
  noChallan,
  onBack,
  onSaved,
}: {
  companyId: string;
  recordId: string;
  seed: JobWorkEditSeed | null;
  title?: string;
  noChallan?: boolean;
  onBack: () => void;
  onSaved?: (savedTypeId?: string) => void;
}) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const held = seed?.record.id === recordId ? seed : null;
  const query = useQuery({
    ...jobWorkRecordDetailQuery(account, companyId, recordId),
    enabled: Boolean(!held && account && companyId && recordId),
  });
  const skeleton = (
    <FormLayerSkeleton
      form="jobWork"
      noChallan={held ? !held.record.makeChallan : noChallan}
      title={
        held
          ? held.record.challanNo
            ? slashTitle(held.record.challanNo, "Edit")
            : "Edit job work"
          : (title ?? "Edit job work")
      }
      editing
      onBack={onBack}
    />
  );
  const data = held ?? query.data;
  if (!data) {
    if (!query.isError) return skeleton;
    return (
      <LayerError
        title="Edit job work"
        message={friendlyError(
          query.error,
          "This job work record could not be loaded.",
        )}
        onBack={onBack}
      />
    );
  }
  return (
    <LazyLoadBoundary
      fallback={
        <LayerError
          title="Edit job work"
          message="This form could not load."
          onBack={onBack}
        />
      }
    >
      <Suspense fallback={skeleton}>
        <JobWorkForm
          companyId={companyId}
          initialRecord={data.record}
          lotStates={data.lotStates}
          onBack={onBack}
          onSaved={(_id, savedTypeId) =>
            onSaved ? onSaved(savedTypeId) : onBack()
          }
        />
      </Suspense>
    </LazyLoadBoundary>
  );
}
