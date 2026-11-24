import { copy } from "@/content/copy";

/** One quiet centred line under the page; no border, no links. */
export function SiteFooter() {
  return (
    <footer className="px-gutter pt-8 pb-[calc(24px+var(--safe-bottom))] text-center text-caption text-ink-faint print:hidden">
      {copy.site.footer}
    </footer>
  );
}
