import { cn } from "@kataria-syntex/shared";
import { ThreadAnchor } from "@/components/thread/thread-anchor";
import { ThreadBead } from "@/components/thread/thread-bead";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { copy } from "@/content/copy";

/** Each step sits a little lower, so the thread slopes through the beads. */
const STEP_DROP = ["", "lg:mt-12", "lg:mt-24"];

/**
 * How ordering works: three steps strung on the thread as beads. Phones
 * stack them down the left lane; wide screens step them across the page.
 * Beads are thread anchors, so they stay outside the reveal transforms.
 */
export function HowItWorks() {
  const { howItWorks } = copy.home;
  return (
    <Section wide lane space="lg" tone="surface" aria-labelledby="how-heading">
      <Reveal>
        <SectionHeading
          id="how-heading"
          size="display"
          title={howItWorks.heading}
          intro={howItWorks.intro}
        />
      </Reveal>
      <ol className="relative mt-14 grid gap-12 lg:mt-24 lg:grid-cols-3 lg:gap-8">
        <ThreadAnchor className="-top-10 hidden -left-[calc(2rem-var(--thread-lane))] lg:block" />
        {howItWorks.steps.map((step, index) => (
          <li key={step.title} className={cn("relative", STEP_DROP[index])}>
            <ThreadBead
              number={index + 1}
              className="absolute top-0 left-[calc(-1*(var(--thread-lane)+0.75rem))] -translate-x-1/2 lg:relative lg:left-0 lg:translate-x-0"
            />
            {index === howItWorks.steps.length - 1 ? (
              <ThreadAnchor className="top-16 hidden left-[calc(100%+2rem-var(--thread-lane))] lg:block" />
            ) : null}
            <Reveal delay={(index + 1) * 70} className="lg:mt-8">
              <h3 className="type-display-3">{step.title}</h3>
              <p className="mt-3 max-w-sm text-pretty text-ink-soft">
                {step.body}
              </p>
            </Reveal>
          </li>
        ))}
      </ol>
      <ThreadAnchor className="bottom-0 lane-start lg:hidden" />
      <ThreadAnchor className="bottom-0 hidden lane-end lg:block" />
    </Section>
  );
}
