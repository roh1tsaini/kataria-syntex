import { Skeleton } from "./motion";
import "./settings-group.css";

/** Loading rows shaped like the Settings list rows they stand in for. */
export function SettingsRowsSkeleton({
  label,
  rows = 3,
  action = false,
  twoLine = false,
}: {
  label: string;
  rows?: number;
  action?: boolean;
  /**
   * Two-line rows (staff, devices, permissions, security) carry a meta line
   * under the title, so the placeholder holds the row's loaded height.
   */
  twoLine?: boolean;
}) {
  return (
    <div role="status" aria-label={label} className="settings-list">
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="settings-list-row" aria-hidden>
          <div className="settings-list-main">
            <Skeleton className="h-4 w-40 max-w-full" />
            {twoLine && <Skeleton className="h-3 w-56 max-w-full" />}
          </div>
          {action ? (
            <Skeleton className="h-(--control-h-sm) w-20 rounded-(--radius-capsule)" />
          ) : (
            <Skeleton className="h-5 w-16" />
          )}
        </div>
      ))}
    </div>
  );
}
