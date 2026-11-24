import { ThreadAnchor } from "@/components/thread/thread-anchor";
import type { ThreadTones } from "@/components/thread/tones";
import { YarnCone } from "@/components/thread/yarn-cone";
import { ButtonLink } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { copy } from "@/content/copy";
import { site } from "@/content/site";

const contactLink =
  "group flex min-h-11 flex-col gap-1 border-t border-line pt-4 transition-colors duration-200 hover:border-ink";

/**
 * Closing call to action: the inquiry action and the desk's phone and
 * WhatsApp, with the cone where the home thread finishes winding.
 */
export function ClosingCta({ tones }: { tones: ThreadTones }) {
  const { closing } = copy.home;
  return (
    <Section
      wide
      lane
      space="lg"
      aria-labelledby="closing-heading"
      containerClassName="grid gap-14 lg:grid-cols-12 lg:items-end lg:gap-x-8"
    >
      <Reveal className="lg:col-span-7">
        <h2 id="closing-heading" className="type-display-2">
          {closing.heading}
        </h2>
        <p className="mt-6 max-w-xl type-lede text-ink-soft">{closing.body}</p>
        <ButtonLink href="/contact" size="lg" className="mt-10">
          {closing.cta}
        </ButtonLink>
        <div className="mt-12 grid max-w-2xl gap-6 sm:grid-cols-2">
          <a href={`tel:${site.contact.phoneHref}`} className={contactLink}>
            <span className="type-label text-ink-soft">
              {closing.callLabel}
            </span>
            <span className="font-display text-2xl font-bold tracking-tight tnum transition-colors duration-200 group-hover:text-accent md:text-3xl">
              {site.contact.phone}
            </span>
          </a>
          <a
            href={site.contact.whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className={contactLink}
          >
            <span className="type-label text-ink-soft">
              {closing.whatsappLabel}
            </span>
            <span className="font-display text-2xl font-bold tracking-tight tnum transition-colors duration-200 group-hover:text-accent md:text-3xl">
              {site.contact.whatsapp}
            </span>
          </a>
        </div>
      </Reveal>
      <div className="relative w-36 sm:w-44 lg:col-span-4 lg:col-start-9 lg:w-full lg:max-w-80 lg:justify-self-center">
        <ThreadAnchor className="top-0 left-[calc(-1*(var(--thread-lane)+0.75rem))] lg:hidden" />
        <YarnCone
          tones={tones}
          anchorClassName="top-[30%] left-[40%] lg:left-[62%] lg:top-[26%]"
        />
      </div>
    </Section>
  );
}
