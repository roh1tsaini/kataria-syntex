import { HankRail } from "@/components/home/hank-rail";
import { ThreadAnchor } from "@/components/thread/thread-anchor";
import { ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { copy, tradeYears, yearsInTrade } from "@/content/copy";
import { site } from "@/content/site";

/**
 * Home hero: the business in one very large line, one inquiry action, and
 * the hank rail as art. Static HTML and CSS only; the text and hanks enter
 * with pre-hydration CSS animations.
 */
export function Hero() {
  const { hero } = copy.home;
  const lines = hero.headingLines;
  return (
    <section
      aria-labelledby="hero-heading"
      className="relative overflow-x-clip"
    >
      <Container
        wide
        lane
        className="grid gap-y-14 pt-10 pb-24 md:pt-14 lg:grid-cols-12 lg:gap-x-8 lg:pt-16 lg:pb-32"
      >
        <div className="relative z-20 lg:col-span-7 lg:pt-4">
          <p className="ks-enter flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft md:text-base">
            <span>{site.contact.addressLines.slice(0, 2).join(", ")}</span>
            <span aria-hidden="true" className="h-px w-8 bg-ink-soft" />
            <span>{yearsInTrade(tradeYears())}</span>
          </p>
          <h1
            id="hero-heading"
            className="ks-enter mt-6 type-display-1"
            style={{ animationDelay: "60ms" }}
          >
            {lines.map((line, index) => (
              <span key={line} className="block">
                {line}
                {index < lines.length - 1 ? " " : null}
              </span>
            ))}
          </h1>
          <p
            className="ks-enter mt-8 max-w-xl type-lede text-ink-soft"
            style={{ animationDelay: "120ms" }}
          >
            {hero.lede}
          </p>
          <div
            className="ks-enter mt-10 flex flex-wrap gap-3"
            style={{ animationDelay: "180ms" }}
          >
            <ButtonLink href="/contact" size="lg">
              {hero.primaryCta}
            </ButtonLink>
            <ButtonLink href="/products" size="lg" variant="ghost">
              {hero.secondaryCta}
            </ButtonLink>
          </div>
        </div>
        <div className="min-w-0 lg:col-span-5">
          <HankRail />
        </div>
      </Container>
      <ThreadAnchor className="bottom-14 left-[30%] lg:hidden" />
      <ThreadAnchor className="bottom-0 lane-start lg:hidden" />
    </section>
  );
}
