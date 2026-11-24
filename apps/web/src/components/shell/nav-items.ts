import { copy } from "@/content/copy";

/** Primary pages, in header order. Labels come from copy.ts. */
export const navItems = [
  { href: "/products", label: copy.nav.products },
  { href: "/shade-card", label: copy.nav.shadeCard },
  { href: "/about", label: copy.nav.about },
  { href: "/contact", label: copy.nav.contact },
] as const;

/** The one inquiry action shown in the header and phone menu. */
export const navCta = { href: "/contact", label: copy.nav.cta } as const;
