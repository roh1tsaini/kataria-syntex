import { ArrowRight } from "lucide-react";
import {
  BLANK_FIELD_VALUE,
  compareFields,
  type DiffField,
} from "./history-diff";
import "./history-diff.css";

export function HistoryComparison({
  before,
  after,
  created,
}: {
  before: DiffField[] | null | undefined;
  after: DiffField[];
  created: boolean;
}) {
  if (!created && before == null) {
    return (
      <p className="history-diff-note">
        Earlier values are unavailable for this change. Comparison is
        unavailable.
      </p>
    );
  }

  const rows = compareFields(before ?? [], after);

  if (created) {
    const filled = rows.filter(
      (row) => row.after !== null && row.after !== "" && !row.afterBlank,
    );
    return (
      <div className="history-diff">
        {filled.length === 0 ? (
          <p className="history-diff-note">No recorded fields.</p>
        ) : (
          <dl
            className="history-diff-list history-diff-created"
            aria-label="Values recorded when this record was created"
          >
            {filled.map((row) => (
              <div key={row.key} className="history-diff-row">
                <dt className="history-diff-label">{row.label}</dt>
                <dd className="history-diff-values">
                  <span className="history-diff-after">{row.after}</span>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    );
  }

  return (
    <div className="history-diff">
      {rows.length === 0 ? (
        <p className="history-diff-note">No field changes.</p>
      ) : (
        <dl className="history-diff-list">
          {rows.map((row) => {
            const beforeText =
              row.before === null || row.before === ""
                ? BLANK_FIELD_VALUE
                : row.before;
            const afterText =
              row.after === null || row.after === ""
                ? BLANK_FIELD_VALUE
                : row.after;
            return (
              <div key={row.key} className="history-diff-row">
                <dt className="history-diff-label">{row.label}</dt>
                <dd className="history-diff-values">
                  <del
                    className={
                      row.before !== null && !row.beforeBlank
                        ? "history-diff-before"
                        : "history-diff-before history-diff-empty"
                    }
                  >
                    {beforeText}
                  </del>
                  <ArrowRight className="history-diff-arrow" aria-hidden />
                  <span className="sr-only"> changed to </span>
                  <ins
                    className={
                      row.after !== null && !row.afterBlank
                        ? "history-diff-after"
                        : "history-diff-after history-diff-empty"
                    }
                  >
                    {afterText}
                  </ins>
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </div>
  );
}
