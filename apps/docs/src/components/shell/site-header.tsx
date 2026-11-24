import { ThemeToggle } from "@/components/shell/theme-toggle";
import { copy } from "@/content/copy";

/**
 * Sticky brand bar, 60 high on wide and 56 on phone plus the top safe area:
 * the business app's mark and wordmark on the left, the Light / Dark /
 * System switch on the right. Glass and the scroll hairline live in
 * globals.css (`docs-header`).
 */
export function SiteHeader() {
  return (
    <>
      <a
        href="#main"
        className="docs-skip rounded-full bg-surface px-4 py-2 text-body font-medium text-ink shadow-float"
      >
        {copy.site.skip}
      </a>
      <header className="docs-header sticky top-0 z-30 pt-(--safe-top) print:hidden">
        <div className="mx-auto flex h-(--header-h) w-full max-w-page items-center justify-between gap-3 px-gutter">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className="grid size-8 shrink-0 place-items-center rounded-mark bg-primary font-heading text-mark font-semibold text-on-primary"
            >
              {copy.site.mark}
            </span>
            <span className="truncate font-heading text-wordmark font-semibold">
              {copy.site.name}
            </span>
          </div>
          <ThemeToggle />
        </div>
      </header>
    </>
  );
}
