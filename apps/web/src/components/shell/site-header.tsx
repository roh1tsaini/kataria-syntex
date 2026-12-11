import Link from "next/link";
import { copy } from "@/content/copy";
import { ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { Wordmark } from "@/components/ui/wordmark";
import { NavLink } from "@/components/shell/nav-link";
import { navCta, navItems } from "@/components/shell/nav-items";
import { PhoneMenu } from "@/components/shell/phone-menu";

/**
 * Solid paper header: wordmark, page links and one inquiry action. The
 * current page is underlined with a short ink strand.
 */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg">
      <Container wide className="flex h-header items-center gap-4">
        <Link
          href="/"
          aria-label={copy.nav.homeLabel}
          className="-ml-1 inline-flex min-h-11 items-center px-1 text-ink"
        >
          <Wordmark className="h-[15px] w-auto sm:h-[17px]" />
        </Link>
        <nav aria-label={copy.nav.label} className="ml-auto hidden md:block">
          <ul className="flex items-center gap-1 lg:gap-3">
            {navItems.map((item) => (
              <li key={item.href}>
                <NavLink
                  href={item.href}
                  className="relative inline-flex min-h-11 items-center px-2.5 text-[length:var(--text-body)] font-medium text-ink-soft transition-colors duration-200 after:absolute after:inset-x-2.5 after:bottom-2 after:h-0.5 after:origin-left after:scale-x-0 after:rounded-full after:bg-ink after:transition-[scale] after:duration-300 after:ease-out hover:text-ink hover:after:scale-x-100 aria-[current=page]:text-ink aria-[current=page]:after:scale-x-100"
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <ButtonLink
          href={navCta.href}
          className="ml-auto hidden sm:inline-flex md:ml-3"
        >
          {navCta.label}
        </ButtonLink>
        <div className="ml-auto sm:ml-0 md:hidden">
          <PhoneMenu />
        </div>
      </Container>
    </header>
  );
}
