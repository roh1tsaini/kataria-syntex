import Link from "next/link";
import { Fragment, type CSSProperties } from "react";
import {
  ArrowUpRight,
  Globe,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  UserPlus,
} from "lucide-react";
import { OpenStatusBadge } from "@/components/contact/open-status";
import { StrandPaths } from "@/components/thread/thread-strand";
import { threadTones } from "@/components/thread/tones";
import { buttonClasses } from "@/components/ui/button";
import { Wordmark } from "@/components/ui/wordmark";
import { copy } from "@/content/copy";
import { shadeColors, threadShade } from "@/content/home-shades";
import { cardLinks, contactCard, type CardLink } from "@/content/links";
import { site } from "@/content/site";
import { tagShades } from "@/content/story-shades";

const icons: Record<CardLink["icon"], typeof Phone> = {
  whatsapp: MessageCircle,
  phone: Phone,
  mail: Mail,
  pin: MapPin,
  globe: Globe,
};

/** Lets long values (email, web address) wrap after a dot or at sign. */
function breakable(value: string) {
  return value.split(/(?<=[.@])/).map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? <wbr /> : null}
      {part}
    </Fragment>
  ));
}

const contactHref = `data:text/vcard;charset=utf-8,${encodeURIComponent(contactCard)}`;
const tones = threadTones(threadShade ? shadeColors(threadShade) : []);

/**
 * Digital visiting card as a swing tag hung on the site thread: the front
 * carries the name, trade, live desk status and the year it started; the
 * back carries the direct contact actions, desk hours and the contact
 * download. A band of real shades runs along the foot. Phones stack front
 * over back; wide screens open the tag out side by side. Values wrap
 * instead of truncating. The tag settles once on load and never loops.
 */
export function VisitingCard() {
  const { links } = copy;
  return (
    <div className="ks-swing relative w-full max-w-md lg:max-w-5xl">
      {/* The thread loop: two strands from the top of the page into the hole. */}
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 80 100"
        preserveAspectRatio="none"
        className="relative z-10 mx-auto block h-16 w-20 overflow-visible sm:h-24"
      >
        <StrandPaths tones={tones} d="M14 -40C16 30 30 78 40 100" />
        <StrandPaths tones={tones} d="M66 -40C64 30 50 78 40 100" />
      </svg>

      <article className="ks-tag -mt-[1.875rem] rounded-b-card bg-ink p-[2px]">
        <div className="ks-tag overflow-hidden rounded-b-[calc(var(--radius-card)-2px)] bg-surface">
          <span
            aria-hidden="true"
            className="mx-auto mt-5 block size-5 rounded-full border-2 border-ink bg-bg shadow-[0_0_0_5px_var(--color-surface-sunken)]"
          />

          <div className="grid lg:grid-cols-[5fr_6fr]">
            <div className="flex flex-col px-5 pt-6 pb-6 sm:px-7 lg:border-r-2 lg:border-ink lg:px-9 lg:pt-8 lg:pb-9">
              <h1 className="text-ink">
                <span className="sr-only">{links.heading}</span>
                <Wordmark className="h-auto w-full" />
              </h1>
              <p className="mt-4 type-lede text-pretty">{links.summary}</p>
              <p className="mt-1 text-ink-soft">{site.base}</p>
              <OpenStatusBadge
                checkingLabel={links.checkingHours}
                className="mt-6 self-start bg-bg"
              />
              <div className="mt-8 border-t border-line pt-4 lg:mt-auto">
                <p className="type-label text-ink-soft">{links.sinceLabel}</p>
                <p className="mt-1 font-mono text-4xl leading-tight tnum">
                  {site.establishedYear}
                </p>
              </div>
            </div>

            <div className="border-t-2 border-ink px-5 pb-6 sm:px-7 lg:border-t-0 lg:px-9 lg:pt-4 lg:pb-9">
              <nav aria-label={links.actionsLabel}>
                <ul>
                  {cardLinks.map((item) => {
                    const Icon = icons[item.icon];
                    const body = (
                      <>
                        <Icon
                          aria-hidden="true"
                          className="size-5 shrink-0 text-accent"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-ink-soft transition-colors duration-200 group-hover:text-accent">
                            {item.label}
                          </span>
                          <span className="block font-display text-xl font-bold tracking-tight [overflow-wrap:anywhere] tnum">
                            {breakable(item.detail)}
                          </span>
                        </span>
                        {item.external ? (
                          <ArrowUpRight
                            aria-hidden="true"
                            className="size-4 shrink-0 text-ink-soft"
                          />
                        ) : null}
                      </>
                    );
                    const className =
                      "group flex min-h-16 items-center gap-4 border-b border-line py-3";
                    return (
                      <li key={item.label}>
                        {item.href.startsWith("/") ? (
                          <Link href={item.href} className={className}>
                            {body}
                          </Link>
                        ) : (
                          <a
                            href={item.href}
                            className={className}
                            {...(item.external
                              ? { target: "_blank", rel: "noopener noreferrer" }
                              : {})}
                          >
                            {body}
                          </a>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </nav>

              <h2 className="mt-6 type-label text-ink-soft">
                {links.hoursHeading}
              </h2>
              <dl className="mt-3 grid gap-1.5">
                {site.hours.map((row) => (
                  <div key={row.days} className="flex justify-between gap-4">
                    <dt className="text-ink-soft">{row.days}</dt>
                    <dd className="text-right font-medium tnum">{row.time}</dd>
                  </div>
                ))}
              </dl>
              <a
                href={contactHref}
                download="kataria-syntex.vcf"
                className={buttonClasses({
                  size: "lg",
                  className: "mt-7 w-full",
                })}
              >
                <UserPlus aria-hidden="true" />
                {links.saveContact}
              </a>
            </div>
          </div>

          <ul aria-hidden="true" className="flex h-9 border-t-2 border-ink">
            {tagShades.map((shade) => (
              <li
                key={shade.code}
                className="flex-1 yarn-swatch yarn-swatch-tint"
                style={
                  {
                    backgroundColor: shade.hex,
                    "--yarn-row-height": "4px",
                  } as CSSProperties
                }
              />
            ))}
          </ul>
        </div>
      </article>
    </div>
  );
}
