import { type ReactNode } from "react";
import { FileQuestionMark } from "lucide-react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { OperationKind } from "@kataria-syntex/shared/packing-challan-core";
import type { OperationRecords } from "@kataria-syntex/shared/packing-challan";
import { useOperationRecord } from "@/lib/operation-queries";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./ui/empty";
import { WorkLayerSkeleton } from "./work-layer-skeleton";
import { WorkPage } from "./work-page";

export function OperationRecordPage<K extends OperationKind>({
  kind,
  company,
  id,
  onBack,
  skeletonWidth = "form",
  skeletonHasDescription = false,
  skeletonTitle,
  skeletonActionLabel,
  children,
}: {
  kind: K;
  company: string;
  id: string;
  onBack: () => void;
  /**
   * The loaded page's work width: detail pages are compact, editors are
   * forms, so the placeholder holds the column the record will occupy.
   */
  skeletonWidth?: "form" | "compact";
  /** Detail pages explain the entry under their title; editors do not. */
  skeletonHasDescription?: boolean;
  /** Real static placeholder title; omit when the record name is fetched. */
  skeletonTitle?: string;
  /** Real static placeholder submit label, e.g., "Save changes". */
  skeletonActionLabel?: string;
  children: (
    record: OperationRecords[K],
    lockedBoxIds: readonly string[],
  ) => ReactNode;
}) {
  const query = useOperationRecord(kind, company, id);
  if (query.data) {
    return children(query.data.record, query.data.lockedBoxIds ?? []);
  }
  if (!query.isError)
    return (
      <WorkLayerSkeleton
        width={skeletonWidth}
        hasDescription={skeletonHasDescription}
        title={skeletonTitle}
        actionLabel={skeletonActionLabel}
        onBack={onBack}
      />
    );
  // A missing entry never loads on a second try, so it gets a calm empty
  // state instead of a retry that fails every time.
  const missing =
    query.error instanceof ApiError && query.error.code === "not_found";
  const register =
    kind === "packing"
      ? "packing"
      : kind === "job_work_send" || kind === "job_work_receive"
        ? "job work"
        : "challans";
  return (
    <WorkPage
      id="operation-record"
      width="compact"
      title={missing ? "Entry" : "Entry unavailable"}
      onBack={onBack}
    >
      {missing ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileQuestionMark aria-hidden />
            </EmptyMedia>
            <EmptyTitle>Entry not found</EmptyTitle>
            <EmptyDescription>
              This entry was deleted, or the link is out of date. Deleted
              entries stay in the Recycle bin for 30 days.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={onBack}>
              Back to {register}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ScreenNotice
          tone="error"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          }
        >
          {friendlyError(query.error)}
        </ScreenNotice>
      )}
    </WorkPage>
  );
}
