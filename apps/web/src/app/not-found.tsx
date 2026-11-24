import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SiteFooter } from "@/components/shell/site-footer";
import { SiteHeader } from "@/components/shell/site-header";
import { navItems } from "@/components/shell/nav-items";
import { ThreadSnap } from "@/components/thread/thread-snap";
import { ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { copy } from "@/content/copy";

export const metadata: Metadata = {
  title: copy.meta.notFound.title,
  description: copy.meta.notFound.description,
  robots: { index: false },
};

/**
 * Not-found page: the site thread snapped in two across the page, a short
 * explanation and the main pages to pick the thread up again.
 */
export default function NotFound() {
  const { notFound } = copy;
  return (
    <>
      <SiteHeader />
      <main
        id="main"
        tabIndex={-1}
        className="flex flex-1 flex-col overflow-x-clip pt-12 pb-20 md:pt-20 md:pb-28"
      >
        <Container wide>
          <p className="font-mono text-sm text-ink-soft">{notFound.code}</p>
          <h1 className="mt-4 max-w-5xl type-display-1">{notFound.heading}</h1>
        </Container>
        <ThreadSnap className="my-6 md:my-10" />
        <Container
          wide
          className="grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-x-8"
        >
          <div className="lg:col-span-5">
            <p className="max-w-xl type-lede text-ink-soft">{notFound.body}</p>
            <ButtonLink href="/" size="lg" className="mt-8">
              {notFound.cta}
            </ButtonLink>
          </div>
          <nav
            aria-labelledby="not-found-pages"
            className="lg:col-span-6 lg:col-start-7"
          >
            <h2 id="not-found-pages" className="type-label text-ink-soft">
              {notFound.linksLabel}
            </h2>
            <ul className="mt-3 border-t-2 border-ink">
              {navItems.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="group flex min-h-16 items-center justify-between gap-6 border-b border-line type-display-3 transition-colors duration-200 hover:text-accent"
                  >
                    {item.label}
                    <ArrowRight
                      aria-hidden="true"
                      className="size-6 shrink-0 transition-transform duration-200 ease-out group-hover:translate-x-1"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </Container>
      </main>
      <SiteFooter />
    </>
  );
}
