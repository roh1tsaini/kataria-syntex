import type { Metadata } from "next";
import { VisitingCard } from "@/components/links/visiting-card";
import { copy } from "@/content/copy";

/**
 * Standalone digital visiting card. It sits outside the (main) route group,
 * so it renders without the site header and footer. The tag hangs from a
 * thread that starts at the top edge of the page.
 */
export const metadata: Metadata = {
  title: copy.meta.links.title,
  description: copy.meta.links.description,
  alternates: { canonical: "/links" },
};

export default function LinksPage() {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="flex flex-1 flex-col items-center overflow-x-clip px-4 pb-12 sm:pb-16"
    >
      <VisitingCard />
    </main>
  );
}
