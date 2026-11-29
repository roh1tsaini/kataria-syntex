import { Skeleton } from "./motion";

/** Loading rows shaped like the Settings list rows they stand in for. */
export function SettingsRowsSkeleton({
  label,
  rows = 3,
  action = false,
}: {
  label: string;
  rows?: number;
  action?: boolean;
}) {
  return (
    <div role="status" aria-label={label} className="settings-list">
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="settings-list-row" aria-hidden>
          <div className="settings-list-main">
            <Skeleton className="h-4 w-40 max-w-full" />
          </div>
          {action ? (
            <Skeleton className="h-(--control-h-sm) w-20 rounded-full" />
          ) : (
            <Skeleton className="h-5 w-16 rounded-(--shape-sm)" />
          )}
        </div>
      ))}
    </div>
  );
}
