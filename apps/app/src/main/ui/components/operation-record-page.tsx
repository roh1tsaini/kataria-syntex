import { type ReactNode } from "react";
import { FileQuestionMark } from "lucide-react";
import { ApiError, friendlyError } from "@kataria-syntex/app-core";
import {
  type OperationKind,
  type OperationRecords,
} from "@kataria-syntex/shared";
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
  children,
}: {
  kind: K;
  company: string;
  id: string;
  onBack: () => void;
  children: (
    record: OperationRecords[K],
    lockedBoxIds: readonly string[],
  ) => ReactNode;
}) {
  const query = useOperationRecord(kind, company, id);
  if (query.data) {
    return children(query.data.record, query.data.lockedBoxIds ?? []);
  }
  if (!query.isError) return <WorkLayerSkeleton width="form" onBack={onBack} />;
  // A missing entry never loads on a second try, so it gets a calm empty
  // state instead of a retry that fails every time.
  const missing =
    query.error instanceof ApiError && query.error.code === "not_found";
  const register = kind === "packing" ? "packing" : "challans";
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
