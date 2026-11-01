import type { Metadata } from "next";
import { BusinessCard } from "@/components/links/BusinessCard";
import { cardLinks, cardMeta } from "@/content/links";
import { site } from "@/content/site";

/**
 * Standalone digital business card (link-in-bio). Lives outside the
 * (main) route group, so it renders without the site header/footer.
 */

export const metadata: Metadata = {
  title: "Links & contact",
  description: `Reach ${site.name} — website, WhatsApp, phone, directions, Instagram and Facebook, straight from Surat.`,
};

export default function LinksPage() {
  return (
    <main id="main" className="flex flex-1 flex-col">
      <BusinessCard
        name={site.name}
        tagline={site.tagline}
        city={site.city}
        meta={cardMeta}
        links={cardLinks}
      />
    </main>
  );
}
