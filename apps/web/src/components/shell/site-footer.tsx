import Link from "next/link";
import { copy } from "@/content/copy";
import { site } from "@/content/site";
import { Container } from "@/components/ui/container";
import { Wordmark } from "@/components/ui/wordmark";
import { navItems } from "@/components/shell/nav-items";

const pages = [...navItems, { href: "/links", label: copy.nav.visitingCard }];

const link =
  "inline-flex min-h-11 items-center underline-offset-4 transition-colors duration-200 hover:text-accent hover:underline";

const cell = "border-ink p-4 md:p-5";

/**
 * Footer as the label on the end of a cone: an ink-ruled card with the
 * business name set large, then labelled fields for trade, base, contact,
 * desk hours and pages, and the year it started in the trade.
 */
export function SiteFooter() {
  const { footer } = copy;
  const year = new Date().getFullYear();
  return (
    <footer className="pt-6 pb-8 md:pt-10 md:pb-12">
      <Container wide>
        <div className="overflow-hidden rounded-card border-2 border-ink bg-surface">
          <div className="flex flex-col gap-4 border-b-2 border-ink p-4 md:flex-row md:items-end md:justify-between md:p-5">
            <p className="w-full shrink-0 text-ink md:w-[26rem] lg:w-[32rem]">
              <Wordmark label={site.name} className="h-auto w-full" />
            </p>
            <p className="max-w-xs text-pretty text-ink-soft md:text-right">
              {footer.summary}
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-12">
            <div className={`${cell} border-b sm:border-r lg:col-span-3`}>
              <h2 className="type-label text-ink-soft">{footer.tradeLabel}</h2>
              <p className="mt-2 font-medium">{footer.tradeValue}</p>
            </div>
            <div className={`${cell} border-b lg:col-span-3 lg:border-r`}>
              <h2 className="type-label text-ink-soft">{footer.baseLabel}</h2>
              <address className="mt-2 font-medium not-italic">
                {site.contact.addressLines.join(", ")}
              </address>
            </div>
            <div className={`${cell} border-b sm:border-r lg:col-span-3`}>
              <h2 className="type-label text-ink-soft">
                {footer.contactHeading}
              </h2>
              <ul className="mt-1 font-medium">
                <li>
                  <a href={`tel:${site.contact.phoneHref}`} className={link}>
                    {footer.callLabel}&nbsp;
                    <span className="tnum">{site.contact.phone}</span>
                  </a>
                </li>
                <li>
                  <a
                    href={site.contact.whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={link}
                  >
                    {footer.whatsappLabel}&nbsp;
                    <span className="tnum">{site.contact.whatsapp}</span>
                  </a>
                </li>
                <li>
                  <a
                    href={`mailto:${site.contact.email}`}
                    className={`${link} [overflow-wrap:anywhere]`}
                  >
                    {site.contact.email}
                  </a>
                </li>
              </ul>
            </div>
            <div className={`${cell} border-b lg:col-span-3`}>
              <h2 className="type-label text-ink-soft">
                {footer.hoursHeading}
              </h2>
              <dl className="mt-2 grid gap-1.5">
                {site.hours.map((row) => (
                  <div key={row.days} className="flex justify-between gap-4">
                    <dt className="text-ink-soft">{row.days}</dt>
                    <dd className="text-right font-medium whitespace-nowrap tnum">
                      {row.time}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-sm text-ink-soft">{footer.hoursNote}</p>
            </div>

            <nav
              aria-labelledby="footer-pages"
              className={`${cell} border-b sm:col-span-2 lg:col-span-9 lg:border-r lg:border-b-0`}
            >
              <h2 id="footer-pages" className="type-label text-ink-soft">
                {footer.pagesHeading}
              </h2>
              <ul className="mt-1 flex flex-wrap gap-x-6 font-display text-xl font-bold tracking-[-0.02em]">
                {pages.map((item) => (
                  <li key={item.href}>
                    <Link href={item.href} className={link}>
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <div className={`${cell} sm:col-span-2 lg:col-span-3`}>
              <h2 className="type-label text-ink-soft">{footer.sinceLabel}</h2>
              <p className="mt-1 font-mono text-4xl leading-tight tnum">
                {site.establishedYear}
              </p>
            </div>
          </div>
        </div>
        <p className="mt-4 text-sm text-ink-soft">
          © {year} {site.name}. {footer.rights}
        </p>
      </Container>
    </footer>
  );
}
