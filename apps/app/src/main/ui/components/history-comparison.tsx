import { compareFields, type DiffField } from "./history-diff";
import "./history-diff.css";

function isFilledValue(value: string | null): value is string {
  return value !== null && value !== "" && value !== "Empty";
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
    const filled = rows.filter((row) => isFilledValue(row.after));
    return (
      <div className="history-diff">
        {filled.length === 0 ? (
          <p className="history-diff-note">No recorded fields.</p>
        ) : (
          <dl className="history-diff-list history-diff-created">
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
          {rows.map((row) => (
            <div key={row.key} className="history-diff-row">
              <dt className="history-diff-label">{row.label}</dt>
              <dd className="history-diff-values">
                <del
                  className={
                    row.before !== null
                      ? "history-diff-before"
                      : "history-diff-before history-diff-empty"
                  }
                >
                  {row.before ?? "Not present"}
                </del>
                <span className="history-diff-arrow" aria-hidden="true">
                  →
                </span>
                <span className="sr-only"> changed to </span>
                <ins
                  className={
                    row.after !== null
                      ? "history-diff-after"
                      : "history-diff-after history-diff-empty"
                  }
                >
                  {row.after ?? "Not present"}
                </ins>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
