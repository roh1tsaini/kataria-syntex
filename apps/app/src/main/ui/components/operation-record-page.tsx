import { type ReactNode } from "react";
import { FileQuestionMark } from "lucide-react";
import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { OperationKind } from "@kataria-syntex/shared/challan-core";
import type { OperationRecords } from "@kataria-syntex/shared/challan";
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
import { WorkPage } from "./work-page";

export function OperationRecordPage<K extends OperationKind>({
  kind,
  company,
  id,
  seed,
  onBack,
  skeleton,
  children,
}: {
  kind: K;
  company: string;
  id: string;
  /** Already-loaded full record from the register list, refreshed quietly. */
  seed?: OperationRecords[K];
  onBack: () => void;
  /** The opened page's own loading frame. */
  skeleton: ReactNode;
  children: (record: OperationRecords[K]) => ReactNode;
}) {
  const query = useOperationRecord(kind, company, id);
  const record = query.data?.record ?? (!query.isError ? seed : undefined);
  if (record) {
    return children(record);
  }
  if (!query.isError) return skeleton;
  // A missing entry never loads on a second try, so it gets a calm empty
  // state instead of a retry that fails every time.
  const missing =
    query.error instanceof ApiError && query.error.code === "not_found";
  const register = kind === "job_work" ? "job work" : "challans";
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
              It was deleted, or the link is old.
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
