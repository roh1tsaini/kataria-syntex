import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@kataria-syntex/shared/cn";
import { products, yarnFamilyLabels } from "@kataria-syntex/shared/products";
import { DyeSteps } from "@/components/about/dye-steps";
import { YearRail } from "@/components/about/year-rail";
import { ThreadAnchor } from "@/components/thread/thread-anchor";
import { ThreadBead } from "@/components/thread/thread-bead";
import { ThreadStory } from "@/components/thread/thread-story";
import { StrandPaths } from "@/components/thread/thread-strand";
import { threadTones } from "@/components/thread/tones";
import { YarnCone } from "@/components/thread/yarn-cone";
import { ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { TextLink } from "@/components/ui/text-link";
import { copy, tradeYears, yearsInTrade } from "@/content/copy";
import { shadeColors, threadShade } from "@/content/home-shades";
import { site } from "@/content/site";

export const metadata: Metadata = {
  title: copy.meta.about.title,
  description: copy.meta.about.description,
  alternates: { canonical: "/about" },
};

const tones = threadTones(threadShade ? shadeColors(threadShade) : []);

/** Ink rules between the fact cells: two columns, then one row wide. */
const FACT_CELLS = [
  "border-b border-r lg:border-b-0",
  "border-b lg:border-r lg:border-b-0",
  "col-span-2 border-b sm:col-span-1 sm:border-r sm:border-b-0",
  "col-span-2 sm:col-span-1",
];

/** Slightly different waves for each struck-out word. */
const STRIKES = [
  "M0 9C24 4 52 13 100 6",
  "M0 6C30 12 64 3 100 10",
  "M0 10C36 5 70 12 100 7",
];

/** Chapter bead: on the phone lane beside the text, in its own column wide. */
const beadClass =
  "absolute top-1 left-[calc(-1*(var(--thread-lane)+0.75rem))] -translate-x-1/2 lg:relative lg:top-0 lg:left-0 lg:translate-x-0";

/**
 * The about story on one thread: it leaves this year's hank on the year
 * rail, passes a bead at each chapter, runs down the lane past the
 * company facts and winds onto the cone at the end.
 */
export default function AboutPage() {
  const { about } = copy;
  const years = tradeYears();
  const thisYear = site.establishedYear + years;
  const facts = [
    {
      term: about.facts.started,
      value: String(site.establishedYear),
      mono: true,
    },
    { term: about.facts.years, value: String(years), mono: true },
    { term: about.facts.base, value: site.base, mono: false },
    { term: about.facts.work, value: about.facts.workValue, mono: false },
  ];
  return (
    <ThreadStory tones={tones}>
      <section
        aria-labelledby="about-heading"
        className="relative overflow-x-clip"
      >
        <Container
          wide
          lane
          className="grid gap-y-8 pt-10 pb-20 md:pt-14 lg:grid-cols-12 lg:gap-x-8 lg:pt-16 lg:pb-28"
        >
          <div className="lg:col-span-8">
            <p className="ks-enter flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft md:text-base">
              <span>{site.contact.addressLines.slice(0, 2).join(", ")}</span>
              <span aria-hidden="true" className="h-px w-8 bg-ink-soft" />
              <span>{yearsInTrade(years)}</span>
            </p>
            <h1
              id="about-heading"
              className="ks-enter mt-6 type-display-1"
              style={{ animationDelay: "60ms" }}
            >
              {about.headingLines.map((line, index) => (
                <span key={line} className="block">
                  {line}
                  {index < about.headingLines.length - 1 ? " " : null}
                </span>
              ))}
            </h1>
          </div>
          <p
            className="ks-enter max-w-xl type-lede text-ink-soft lg:col-span-4 lg:self-end"
            style={{ animationDelay: "120ms" }}
          >
            {about.lede}
          </p>
          <YearRail
            from={site.establishedYear}
            to={thisYear}
            caption={about.railCaption}
            className="mt-6 lg:col-span-12 lg:mt-14"
          />
        </Container>
      </section>

      <Section
        wide
        lane
        space="lg"
        aria-labelledby="trade-heading"
        className="pt-0 md:pt-0 lg:pt-4"
        containerClassName="grid gap-y-10 lg:grid-cols-12 lg:gap-x-8"
      >
        <div className="relative lg:col-span-2">
          <ThreadBead number={1} className={beadClass} />
        </div>
        <Reveal className="lg:col-span-10">
          <h2 id="trade-heading" className="max-w-4xl type-display-2">
            {about.trade.heading}
          </h2>
          <p className="mt-6 max-w-2xl type-lede text-ink-soft">
            {about.trade.body}
          </p>
          <ul className="mt-10 grid border-t-2 border-ink sm:grid-cols-2 sm:gap-x-8">
            {products.map((product) => (
              <li key={product.slug}>
                <Link
                  href={`/products/${product.slug}`}
                  className="group flex min-h-16 items-center justify-between gap-4 border-b border-line py-3"
                >
                  <span className="min-w-0">
                    <span className="block heading-card transition-colors duration-200 group-hover:text-accent md:text-2xl">
                      {product.name}
                    </span>
                    <span className="mt-0.5 block text-sm text-ink-soft">
                      {yarnFamilyLabels[product.family]}
                    </span>
                  </span>
                  <ArrowRight
                    aria-hidden="true"
                    className="size-5 shrink-0 transition-transform duration-200 ease-out group-hover:translate-x-1"
                  />
                </Link>
              </li>
            ))}
          </ul>
          <TextLink href="/products" className="mt-5">
            {about.trade.link}
          </TextLink>
        </Reveal>
        <ThreadAnchor className="bottom-0 lane-start" />
      </Section>

      <Section
        tone="dark"
        wide
        lane
        space="lg"
        aria-labelledby="dyeing-heading"
        containerClassName="grid gap-y-10 lg:grid-cols-12 lg:gap-x-8"
      >
        <div className="relative lg:col-span-2">
          <ThreadBead number={2} className={beadClass} />
        </div>
        <Reveal className="lg:col-span-5">
          <h2 id="dyeing-heading" className="type-display-2">
            {about.dyeing.heading}
          </h2>
          <p className="mt-6 max-w-xl type-lede text-on-dark-soft">
            {about.dyeing.body}
          </p>
          <TextLink href="/shade-card" className="mt-6">
            {about.dyeing.link}
          </TextLink>
        </Reveal>
        <Reveal delay={70} className="lg:col-span-5 lg:self-end">
          <DyeSteps
            label={about.dyeing.stagesLabel}
            stages={about.dyeing.stages}
          />
        </Reveal>
        <ThreadAnchor className="bottom-0 lane-start" />
      </Section>

      <Section
        wide
        lane
        space="lg"
        aria-labelledby="quotes-heading"
        containerClassName="grid gap-y-10 lg:grid-cols-12 lg:gap-x-8"
      >
        <div className="relative lg:col-span-2">
          <ThreadBead number={3} className={beadClass} />
        </div>
        <div className="grid gap-y-10 lg:col-span-10 lg:grid-cols-10 lg:gap-x-8">
          <Reveal className="lg:col-span-5">
            <h2 id="quotes-heading" className="type-display-2">
              {about.quotes.heading}
            </h2>
            <p className="mt-6 max-w-xl type-lede text-ink-soft">
              {about.quotes.body}
            </p>
          </Reveal>
          <div className="lg:col-span-5 lg:pt-3">
            <p className="type-label text-ink-soft">
              {about.quotes.notOfferedLabel}
            </p>
            {/* Each word is struck out with a short length of the thread. */}
            <ul className="mt-4 grid gap-1">
              {about.quotes.notOffered.map((word, index) => (
                <li key={word} className="relative w-fit">
                  <s className="type-display-2 text-ink-soft no-underline">
                    {word}
                  </s>
                  <svg
                    aria-hidden="true"
                    focusable="false"
                    viewBox="0 0 100 16"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute top-[54%] -left-[0.2em] h-4 w-[calc(100%+0.4em)] -translate-y-1/2 overflow-visible"
                  >
                    <StrandPaths
                      tones={tones}
                      d={STRIKES[index % STRIKES.length]}
                    />
                  </svg>
                </li>
              ))}
            </ul>
            <p className="mt-6 type-display-2 text-accent">
              {about.quotes.offered}
            </p>
          </div>
        </div>
        <ThreadAnchor className="bottom-0 lane-start" />
      </Section>

      <Section
        wide
        lane
        space="md"
        aria-label={about.facts.label}
        className="pt-0 md:pt-0"
      >
        <Reveal>
          <dl className="grid grid-cols-2 overflow-hidden rounded-card border-2 border-ink bg-surface lg:grid-cols-12">
            {facts.map((fact, index) => (
              <div
                key={fact.term}
                className={cn(
                  "border-ink p-4 md:p-5",
                  FACT_CELLS[index],
                  fact.mono ? "lg:col-span-2" : "lg:col-span-4",
                )}
              >
                <dt className="type-label text-ink-soft">{fact.term}</dt>
                <dd
                  className={
                    fact.mono
                      ? "mt-1 font-mono text-4xl leading-tight tnum"
                      : "mt-2 text-lg font-medium text-pretty"
                  }
                >
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        </Reveal>
        <ThreadAnchor className="bottom-0 lane-start" />
      </Section>

      <Section
        wide
        lane
        space="lg"
        aria-labelledby="about-closing-heading"
        containerClassName="grid gap-14 lg:grid-cols-12 lg:items-end lg:gap-x-8"
      >
        <Reveal className="lg:col-span-7">
          <h2 id="about-closing-heading" className="type-display-2">
            {about.closing.heading}
          </h2>
          <p className="mt-6 max-w-xl type-lede text-ink-soft">
            {about.closing.body}
          </p>
          <ButtonLink href="/contact" size="lg" className="mt-10">
            {about.closing.cta}
          </ButtonLink>
        </Reveal>
        <div className="relative w-36 sm:w-44 lg:col-span-4 lg:col-start-9 lg:w-full lg:max-w-72 lg:justify-self-center">
          <ThreadAnchor className="top-0 left-[calc(-1*(var(--thread-lane)+0.75rem))] lg:hidden" />
          <YarnCone
            tones={tones}
            anchorClassName="top-[30%] left-[40%] lg:left-[62%] lg:top-[26%]"
          />
        </div>
      </Section>
    </ThreadStory>
  );
}
