import type { Metadata } from "next";
import { ArrowUpRight } from "lucide-react";
import { InquiryForm } from "@/components/contact/inquiry-form";
import { OpenStatusBadge } from "@/components/contact/open-status";
import { ThreadRule } from "@/components/thread/thread-rule";
import { Container } from "@/components/ui/container";
import { Section } from "@/components/ui/section";
import { copy } from "@/content/copy";
import { site } from "@/content/site";

export const metadata: Metadata = {
  title: copy.meta.contact.title,
  description: copy.meta.contact.description,
  alternates: { canonical: "/contact" },
};

const { details } = copy.contact;

const cell = "border-b-2 border-ink p-4 md:p-5";
const bigValue =
  "block font-display text-2xl font-bold tracking-tight tnum transition-colors duration-200 group-hover:text-accent";

/**
 * Contact: the inquiry form as a requirement slip, with the desk beside it
 * as a ruled label card (direct lines, desk hours with live status and the
 * map). The site thread runs under the page head.
 */
export default function ContactPage() {
  return (
    <>
      <header className="relative overflow-x-clip">
        <Container
          wide
          className="grid gap-8 pt-12 pb-16 md:pt-16 md:pb-20 lg:grid-cols-12 lg:items-end lg:gap-x-8"
        >
          <div className="lg:col-span-8">
            <p className="ks-enter text-sm text-ink-soft md:text-base">
              {site.contact.addressLines.slice(0, 2).join(", ")}
            </p>
            <h1
              className="ks-enter mt-5 type-display-2"
              style={{ animationDelay: "60ms" }}
            >
              {copy.contact.heading}
            </h1>
          </div>
          <p
            className="ks-enter max-w-xl type-lede text-ink-soft lg:col-span-4"
            style={{ animationDelay: "120ms" }}
          >
            {copy.contact.lede}
          </p>
        </Container>
        <ThreadRule className="absolute inset-x-0 bottom-0" />
      </header>

      <Section
        wide
        space="md"
        containerClassName="grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-x-8"
      >
        <div className="min-w-0 lg:col-span-8">
          <InquiryForm />
        </div>

        <aside
          aria-labelledby="desk-heading"
          className="min-w-0 overflow-hidden rounded-card border-2 border-ink bg-surface lg:sticky lg:top-[calc(var(--spacing-header)+24px)] lg:col-span-4"
        >
          <div
            className={`${cell} flex flex-wrap items-center justify-between gap-3`}
          >
            <h2 id="desk-heading" className="heading-card">
              {details.heading}
            </h2>
            <OpenStatusBadge
              checkingLabel={details.checkingHours}
              className="bg-bg"
            />
          </div>

          <dl>
            <div className="border-b border-line p-4 md:p-5">
              <dt className="type-label text-ink-soft">{details.phone}</dt>
              <dd className="mt-1">
                <a
                  href={`tel:${site.contact.phoneHref}`}
                  className="group inline-flex min-h-11 items-center"
                >
                  <span className={bigValue}>{site.contact.phone}</span>
                </a>
              </dd>
            </div>
            <div className="border-b border-line p-4 md:p-5">
              <dt className="type-label text-ink-soft">{details.whatsapp}</dt>
              <dd className="mt-1">
                <a
                  href={site.contact.whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group inline-flex min-h-11 items-center"
                >
                  <span className={bigValue}>{site.contact.whatsapp}</span>
                </a>
              </dd>
            </div>
            <div className="border-b border-line p-4 md:p-5">
              <dt className="type-label text-ink-soft">{details.email}</dt>
              <dd className="mt-1">
                <a
                  href={`mailto:${site.contact.email}`}
                  className="inline-flex min-h-11 items-center font-semibold [overflow-wrap:anywhere] transition-colors duration-200 hover:text-accent"
                >
                  {site.contact.email}
                </a>
              </dd>
            </div>
            <div className={cell}>
              <dt className="type-label text-ink-soft">{details.address}</dt>
              <dd className="mt-2">
                <address className="font-semibold not-italic">
                  {site.contact.addressLines.join(", ")}
                </address>
              </dd>
            </div>
          </dl>

          <div className={cell}>
            <h3 className="type-label text-ink-soft">{details.hoursHeading}</h3>
            <dl className="mt-3 grid gap-1.5">
              {site.hours.map((row) => (
                <div key={row.days} className="flex justify-between gap-4">
                  <dt className="text-ink-soft">{row.days}</dt>
                  <dd className="text-right font-medium tnum">{row.time}</dd>
                </div>
              ))}
            </dl>
          </div>

          <iframe
            title={details.mapTitle}
            src={site.contact.mapEmbedUrl}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="block aspect-[4/3] w-full border-0 bg-surface-sunken"
          />
          <a
            href={site.contact.mapsHref}
            target="_blank"
            rel="noopener noreferrer"
            className="group flex min-h-12 items-center justify-between gap-3 border-t-2 border-ink px-4 font-semibold transition-colors duration-200 hover:text-accent md:px-5"
          >
            <span>
              {details.mapLink}
              <span className="ml-3 font-mono text-sm font-normal text-ink-soft">
                {site.contact.coords}
              </span>
            </span>
            <ArrowUpRight
              aria-hidden="true"
              className="size-4 shrink-0 transition-transform duration-200 ease-out group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
            />
          </a>
        </aside>
      </Section>
    </>
  );
}
