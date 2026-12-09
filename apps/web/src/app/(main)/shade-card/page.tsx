import type { Metadata } from "next";
import { shadePages, shades } from "@kataria-syntex/shared/shades";
import { ShadeExplorer } from "@/components/shade/shade-explorer";
import { ShadeWarp } from "@/components/shade/shade-warp";
import { Container } from "@/components/ui/container";
import { copy } from "@/content/copy";

const { shadeCard: meta } = copy.meta;
const { shadeCard: text } = copy;

export const metadata: Metadata = {
  title: meta.title,
  description: meta.description,
  alternates: { canonical: "/shade-card" },
};

/**
 * The shade card as the site's showpiece: an ink field like the home shade
 * centrepiece, a display head, every shade woven into one warp, and the
 * working card below it.
 */
export default function ShadeCardPage() {
  return (
    <div data-surface="dark" className="flex-1 bg-dark text-on-dark">
      <header>
        <Container
          wide
          className="grid gap-8 pt-12 pb-14 md:pt-16 lg:grid-cols-12 lg:gap-x-8 lg:pt-20 lg:pb-20"
        >
          <div className="lg:col-span-8">
            <p className="ks-enter flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-on-dark-soft md:text-base">
              <span>{text.cardName}</span>
              <span aria-hidden="true" className="h-px w-8 bg-on-dark-soft" />
              <span>{text.cardSummary(shades.length, shadePages.length)}</span>
            </p>
            <h1
              className="ks-enter mt-6 type-display-1"
              style={{ animationDelay: "60ms" }}
            >
              {text.heading}
            </h1>
          </div>
          <p
            className="ks-enter max-w-md type-lede text-on-dark-soft lg:col-span-4 lg:self-end"
            style={{ animationDelay: "120ms" }}
          >
            {text.lede}
          </p>
        </Container>
        <ShadeWarp className="ks-enter h-20 [animation-delay:180ms] md:h-32" />
      </header>
      <Container wide className="pt-14 pb-20 md:pt-20 md:pb-28">
        <ShadeExplorer />
      </Container>
    </div>
  );
}
