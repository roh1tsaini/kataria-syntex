import { type ReactNode } from "react";
import { friendlyError } from "@kataria-syntex/app-core";
import {
  type OperationKind,
  type OperationRecords,
} from "@kataria-syntex/shared";
import { useOperationRecord } from "@/lib/operation-queries";
import { ScreenNotice } from "./screen-notice";
import { Button } from "./ui/button";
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
  return (
    <WorkPage
      id="operation-record"
      width="compact"
      title={query.isPending ? "Loading entry…" : "Entry unavailable"}
      onBack={onBack}
    >
      {query.isError && (
        <ScreenNotice
          tone="error"
          action={<Button onClick={() => void query.refetch()}>Retry</Button>}
        >
          {friendlyError(query.error)}
        </ScreenNotice>
      )}
    </WorkPage>
  );
}
