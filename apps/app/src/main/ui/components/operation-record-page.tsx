import { type ReactNode } from "react";
import type { ChallanRecord } from "@kataria-syntex/shared/challan";
import { useOperationRecord } from "@/lib/operation-queries";
import { recordGone } from "@/lib/record-gone";
import { useAccess } from "@/ui/hooks/use-access";
import { RecordUnavailable } from "./record-unavailable";

/** Reads one challan for the page that shows or edits it. */
export function ChallanRecordPage({
  company,
  id,
  seed,
  editing = false,
  onBack,
  skeleton,
  children,
}: {
  company: string;
  id: string;
  /** The record as the list holds it, refreshed quietly. */
  seed?: ChallanRecord;
  /** A form keeps what was typed, whatever a later read says. */
  editing?: boolean;
  onBack: () => void;
  /** The opened page's own loading frame. */
  skeleton: ReactNode;
  children: (record: ChallanRecord) => ReactNode;
}) {
  const { data, error, isFetching, refetch } = useOperationRecord(
    "challan",
    company,
    id,
  );
  const { remove } = useAccess("challans");
  // A failed refresh keeps the challan on screen, unless it was deleted.
  const record = data?.record ?? (error ? undefined : seed);
  if (record && (editing || !recordGone(error))) return children(record);
  if (!error) return skeleton;
  return (
    <RecordUnavailable
      name="Challan"
      register="challans"
      restorable={remove}
      error={error}
      busy={isFetching}
      onRetry={() => void refetch()}
      onBack={onBack}
    />
  );
}
