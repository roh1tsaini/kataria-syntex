import { useState } from "react";
import { Button } from "@/ui/components/ui/button";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { compareFields, type DiffField } from "./history-diff";
import "./history-diff.css";

type Layout = "side-by-side" | "stacked";
const preference = "ks-history-layout.v1";
function initialLayout(): Layout {
  try {
    const saved = localStorage.getItem(preference);
    if (saved === "stacked" || saved === "side-by-side") return saved;
  } catch {
    /* Device preference is optional. */
  }
  return window.matchMedia("(width < 768px)").matches
    ? "stacked"
    : "side-by-side";
}
export function HistoryComparison({
  before,
  after,
  created,
}: {
  before: DiffField[] | null | undefined;
  after: DiffField[];
  created: boolean;
}) {
  const [layout, setLayout] = useState<Layout>(initialLayout);
  if (!created && before == null)
    return (
      <p className="history-diff-note">
        Earlier values are unavailable for this change. Comparison is
        unavailable.
      </p>
    );
  const rows = compareFields(before ?? [], after);
  function choose(value: Layout) {
    setLayout(value);
    try {
      localStorage.setItem(preference, value);
    } catch {
      /* Device preference is optional. */
    }
  }
  // A creation has no earlier values: list what was recorded, without a
  // column of empty "before" boxes or a layout switch.
  if (created)
    return (
      <div className="history-diff">
        {rows.length === 0 ? (
          <p className="history-diff-note">No recorded fields.</p>
        ) : (
          <dl className="history-diff-list history-diff-created">
            {rows.map((row) => (
              <div key={row.key} className="history-diff-row">
                <dt className="break-words">{row.label}</dt>
                <dd className="history-diff-values created">
                  <div className="history-diff-after">
                    <strong>+ After</strong>
                    <span
                      className={
                        row.after !== null
                          ? "text-foreground break-words"
                          : "text-muted-foreground italic"
                      }
                    >
                      {row.after ?? "Not present"}
                    </span>
                  </div>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    );
  return (
    <div className="history-diff">
      <SlidingChoiceGroup
        className="history-diff-controls segmented-choice"
        role="group"
        aria-label="Comparison layout"
      >
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={layout === "side-by-side"}
          data-choice-item=""
          onClick={() => choose("side-by-side")}
        >
          <SlidingChoiceIndicator active={layout === "side-by-side"} />
          <span>Side by side</span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={layout === "stacked"}
          data-choice-item=""
          onClick={() => choose("stacked")}
        >
          <SlidingChoiceIndicator active={layout === "stacked"} />
          <span>Stacked</span>
        </Button>
      </SlidingChoiceGroup>
      {rows.length === 0 ? (
        <p className="history-diff-note">No field changes.</p>
      ) : (
        <dl className="history-diff-list">
          {rows.map((row) => (
            <div key={row.key} className="history-diff-row">
              <dt className="break-words">{row.label}</dt>
              <dd className={`history-diff-values ${layout}`}>
                <div className="history-diff-before">
                  <strong>− Before</strong>
                  <span
                    className={
                      row.before !== null
                        ? "text-foreground break-words"
                        : "text-muted-foreground italic"
                    }
                  >
                    {row.before ?? "Not present"}
                  </span>
                </div>
                <div className="history-diff-after">
                  <strong>+ After</strong>
                  <span
                    className={
                      row.after !== null
                        ? "text-foreground break-words"
                        : "text-muted-foreground italic"
                    }
                  >
                    {row.after ?? "Not present"}
                  </span>
                </div>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
