import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { PaperRecord } from "@/lib/challan-paper";
import { jobWorkRecordDetailQuery } from "@/lib/job-work-flow-queries";
import { registerAccountKey } from "@/lib/query";
import { ChallanPaperPage } from "@/ui/components/challan-paper-page";
import { ChallanPaperSkeleton } from "@/ui/components/challan-paper-skeleton";
import { slashTitle } from "@/ui/components/heading-text";
import { ScreenNotice } from "@/ui/components/screen-notice";
import { WorkPage } from "@/ui/components/work-page";

/** The paper of a job work record, over the view it was opened from. */
export function JobWorkPaper({
  companyId,
  recordId,
  onBack,
}: {
  companyId: string;
  recordId: string;
  onBack: () => void;
}) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const query = useQuery({
    ...jobWorkRecordDetailQuery(account, companyId, recordId),
    enabled: Boolean(account && companyId && recordId),
  });
  const record = query.data?.record;
  const paper = useMemo<PaperRecord | null>(
    () =>
      record?.makeChallan && record.challanNo
        ? { kind: "job_work", ...record }
        : null,
    [record],
  );
  if (query.isPending)
    return <ChallanPaperSkeleton jobWork only onBack={onBack} />;
  if (!paper || !record)
    return (
      <WorkPage
        id="job-work-paper"
        width="compact"
        title="Challan"
        onBack={onBack}
      >
        <ScreenNotice tone="error">
          {record
            ? "This job work has no challan."
            : friendlyError(query.error, "Could not load the challan.")}
        </ScreenNotice>
      </WorkPage>
    );
  return (
    <ChallanPaperPage
      id="job-work-paper"
      record={paper}
      title={slashTitle(record.challanNo ?? "Challan", record.jobWorkerName)}
      onBack={onBack}
      moreLabel="More challan actions"
    />
  );
}
