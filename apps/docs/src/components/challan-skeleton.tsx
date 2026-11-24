/**
 * Loading state shaped like the real layout: the title and toolbar, then the
 * sheet on wide or the view switch and detail rows on phone. It appears only
 * after 180 ms so a quick answer never flashes it, then every block pulses
 * softly (globals.css `docs-skeleton` and `docs-pulse`).
 */
export function ChallanSkeleton() {
  return (
    <div aria-hidden="true" className="docs-skeleton">
      <div className="mx-auto hidden w-full max-w-page px-gutter pt-8 md:block">
        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="docs-pulse h-9 w-64 rounded-control" />
            <div className="docs-pulse mt-2 h-4 w-44 rounded-full" />
          </div>
          <div className="flex items-center gap-2">
            <div className="docs-pulse h-(--control-h) w-44 rounded-full" />
            <div className="docs-pulse h-(--control-h) w-28 rounded-full" />
            <div className="docs-pulse h-(--control-h) w-44 rounded-full" />
          </div>
        </div>
        <div className="docs-pulse mx-auto mt-6 aspect-[148/210] w-full max-w-[calc(var(--container-sheet)*1.2)]" />
      </div>

      <div className="px-gutter pt-5 md:hidden">
        <div className="docs-pulse h-8 w-48 rounded-control" />
        <div className="docs-pulse mt-2 h-4 w-40 rounded-full" />
        <div className="docs-pulse mt-4 h-(--control-h) w-full rounded-full" />
        <div className="mt-6 rounded-panel border border-line bg-surface px-4 shadow-surface">
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <div
              key={row}
              className="flex h-13 items-center justify-between border-b border-line last:border-b-0"
            >
              <div className="docs-pulse h-3.5 w-20 rounded-full" />
              <div className="docs-pulse h-3.5 w-28 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
