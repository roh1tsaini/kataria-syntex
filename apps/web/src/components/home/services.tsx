import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { YarnSwatch } from "@/components/shade/YarnSwatch";
import { ThreadAnchor } from "@/components/thread/thread-anchor";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { TextLink } from "@/components/ui/text-link";
import { copy } from "@/content/copy";
import { labDipShades, shadeColors } from "@/content/home-shades";

/** Fibre groups in the range, linked to the filtered yarn index. */
const fibres = ["Cotton", "Polyester", "Dyed"] as const;

/**
 * What the business does, trading first. Two staggered columns with the
 * thread running down the open lane between them on wide screens.
 */
export function Services() {
  const { services, range } = copy.home;
  return (
    <Section
      wide
      lane
      space="lg"
      aria-labelledby="services-heading"
      containerClassName="grid gap-y-16 lg:grid-cols-12 lg:gap-x-8 lg:gap-y-20"
    >
      <ThreadAnchor className="top-16 lane-start lg:hidden" />
      <ThreadAnchor className="top-40 lane-start lg:hidden" />
      <Reveal className="lg:col-span-8">
        <SectionHeading
          id="services-heading"
          size="display"
          title={services.heading}
          intro={services.intro}
        />
      </Reveal>
      <ThreadAnchor className="static hidden lg:col-start-11 lg:row-start-1 lg:block lg:self-end lg:justify-self-center" />

      <Reveal
        delay={70}
        className="border-t-2 border-ink pt-6 lg:col-span-5 lg:row-start-2"
      >
        <h3 className="type-display-3">{services.trading.title}</h3>
        <p className="mt-4 max-w-md text-pretty text-ink-soft">
          {services.trading.body}
        </p>
        <ul className="mt-8 max-w-md border-t border-line">
          {fibres.map((fibre) => (
            <li key={fibre}>
              <Link
                href={`/products?type=${fibre.toLowerCase()}`}
                className="group flex min-h-14 items-center justify-between border-b border-line type-display-3 transition-colors duration-200 hover:text-accent"
              >
                {fibre} {range.groupSuffix}
                <ArrowRight
                  aria-hidden="true"
                  className="size-6 transition-transform duration-200 ease-out group-hover:translate-x-1"
                />
              </Link>
            </li>
          ))}
        </ul>
        <TextLink href="/products" className="mt-5">
          {services.trading.link}
        </TextLink>
      </Reveal>

      <ThreadAnchor className="static hidden lg:col-span-2 lg:col-start-6 lg:row-start-2 lg:block lg:self-start lg:justify-self-center" />
      <ThreadAnchor className="static hidden lg:col-span-2 lg:col-start-6 lg:row-start-2 lg:block lg:self-end lg:justify-self-center" />

      <Reveal
        delay={140}
        className="border-t-2 border-ink pt-6 lg:col-span-5 lg:col-start-8 lg:row-start-2 lg:mt-32"
      >
        <h3 className="type-display-3">{services.dyeing.title}</h3>
        <p className="mt-4 max-w-md text-pretty text-ink-soft">
          {services.dyeing.body}
        </p>
        <figure className="mt-8">
          <ul className="grid max-w-md grid-cols-3 gap-3">
            {labDipShades.map((shade) => (
              <li key={shade.code}>
                <YarnSwatch
                  colors={shadeColors(shade)}
                  rowHeight={7}
                  seed={shade.code}
                  className="aspect-[3/4] w-full"
                />
                <p className="mt-2 font-mono text-[13px] text-ink-soft">
                  {shade.code}
                </p>
              </li>
            ))}
          </ul>
          <figcaption className="mt-3 text-sm text-ink-soft">
            {services.dyeing.swatchNote}
          </figcaption>
        </figure>
        <TextLink href="/shade-card" className="mt-5">
          {services.dyeing.link}
        </TextLink>
      </Reveal>
    </Section>
  );
}
