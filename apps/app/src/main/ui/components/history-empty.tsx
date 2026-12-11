import { RotateCcwClock } from "lucide-react";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/components/ui/empty";

/**
 * The empty state every change history shows before its first saved change.
 * One home for the copy: six pages render it, and it reads the same on all.
 */
export function HistoryEmpty() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <RotateCcwClock aria-hidden />
        </EmptyMedia>
        <EmptyTitle>No saved changes yet</EmptyTitle>
        <EmptyDescription>
          Changes to this record appear here as they are saved.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
