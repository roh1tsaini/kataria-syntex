import { ShadeCentrepiece } from "@/components/home/shade-centrepiece";
import { ThreadAnchor } from "@/components/thread/thread-anchor";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { TextLink } from "@/components/ui/text-link";
import { copy } from "@/content/copy";

/**
 * The shade card centrepiece on an ink field, where dyed colour reads at
 * its strongest. The thread runs down the right lane on wide screens.
 */
export function ShadeTeaser() {
  const { shades } = copy.home;
  return (
    <Section
      tone="dark"
      wide
      lane
      space="lg"
      aria-labelledby="shades-heading"
      containerClassName="grid gap-12 lg:grid-cols-12 lg:gap-x-8 lg:gap-y-16"
    >
      <Reveal className="lg:col-span-6 lg:row-start-1">
        <SectionHeading
          id="shades-heading"
          size="display"
          title={shades.heading}
          intro={shades.body}
        />
        <p className="mt-6 text-on-dark-soft">{shades.hint}</p>
        <TextLink href="/shade-card" className="mt-4">
          {shades.cta}
        </TextLink>
      </Reveal>
      <ShadeCentrepiece />
      <ThreadAnchor className="bottom-0 lane-start lg:hidden" />
      <ThreadAnchor className="bottom-0 hidden lane-end lg:block" />
    </Section>
  );
}
