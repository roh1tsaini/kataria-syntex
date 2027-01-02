import { ChevronDown } from "lucide-react";
import { FieldSkeleton } from "@/ui/components/field-skeleton";
import { TextBar } from "@/ui/components/motion";
import { Button } from "@/ui/components/ui/button";
// The sheet's own frame, apart from the page skeletons: Home opens this sheet
// and shows none of those pages.
import "@/ui/styles/job-work.css";
import "./job-lots.css";

/** Return sheet body placeholder matching single-lot fields or multi-lot rows. */
export function ReturnSheetBodySkeleton({
  count = 1,
  multi = false,
}: {
  count?: number;
  multi?: boolean;
}) {
  if (multi) {
    const rows = Math.min(Math.max(count, 2), 4);
    return (
      <ul
        className="jw-return-lot-list"
        role="status"
        aria-label="Loading lots…"
      >
        {Array.from({ length: rows }, (_, index) => (
          <li key={index} className="jw-return-lot-item" aria-hidden>
            <div className="min-w-0">
              <div className="jw-return-title">
                <TextBar className="w-36" />
              </div>
              <div className="jw-return-sub">
                <TextBar className="w-48" />
              </div>
            </div>
            <Button type="button" variant="outline" size="sm" disabled>
              Count
            </Button>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div
      className="grid gap-(--space-3)"
      role="status"
      aria-label="Loading lots…"
    >
      <div className="form-head jw-return-grid" aria-hidden>
        <FieldSkeleton label="Return date" />
      </div>
      <div className="jw-return-grid" aria-hidden>
        <FieldSkeleton label="Cones back" />
        <FieldSkeleton label="Rejected" />
        <FieldSkeleton label="Weight (kg)" />
      </div>
      <div className="disclosure-row" aria-hidden>
        <div className="disclosure-row-trigger">
          <span className="disclosure-row-summary">More</span>
          <ChevronDown className="disclosure-row-chevron" />
        </div>
      </div>
    </div>
  );
}
