import type { Metadata } from "next";
import { products } from "@kataria-syntex/shared/products";
import { ProductFilter } from "@/components/products/product-filter";
import { ProductIndex } from "@/components/products/product-index";
import { ThreadRule } from "@/components/thread/thread-rule";
import { ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { Section } from "@/components/ui/section";
import { copy } from "@/content/copy";
import { site } from "@/content/site";

const { products: meta } = copy.meta;
const { products: text } = copy;

export const metadata: Metadata = {
  title: meta.title,
  description: meta.description,
  alternates: { canonical: "/products" },
};

/**
 * The yarn range as a printed index: a display head whose contents list is
 * the type filter, then one block per fibre group with its photo and spec
 * rows, divided by runs of the site thread.
 */
export default function ProductsPage() {
  return (
    <>
      <header className="relative">
        <Container
          wide
          className="grid gap-12 pt-12 pb-20 md:pt-16 lg:grid-cols-12 lg:gap-x-8 lg:pt-20 lg:pb-24"
        >
          <div className="lg:col-span-7">
            <p className="ks-enter flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft md:text-base">
              <span>{site.contact.addressLines.slice(0, 2).join(", ")}</span>
              <span aria-hidden="true" className="h-px w-8 bg-ink-soft" />
              <span>{text.yarnCount(products.length)}</span>
            </p>
            <h1
              className="ks-enter mt-6 type-display-1"
              style={{ animationDelay: "60ms" }}
            >
              {text.heading}
            </h1>
            <p
              className="ks-enter mt-8 max-w-xl type-lede text-ink-soft"
              style={{ animationDelay: "120ms" }}
            >
              {text.lede}
            </p>
          </div>
          <ProductFilter className="ks-enter lg:col-span-4 lg:col-start-9 lg:self-end [animation-delay:180ms]" />
        </Container>
        <ThreadRule className="absolute inset-x-0 bottom-0" />
      </header>

      <Container wide className="pb-16 md:pb-24">
        <ProductIndex />
        <p className="mt-10 max-w-2xl text-sm text-ink-soft">
          {text.colorNote}
        </p>
      </Container>

      <Section
        tone="dark"
        wide
        space="lg"
        aria-labelledby="products-closing-heading"
        containerClassName="grid gap-10 lg:grid-cols-12 lg:items-end lg:gap-x-8"
      >
        <div className="lg:col-span-8">
          <h2 id="products-closing-heading" className="type-display-2">
            {text.closing.heading}
          </h2>
          <p className="mt-6 max-w-xl type-lede text-on-dark-soft">
            {text.closing.body}
          </p>
        </div>
        <ButtonLink
          href="/contact"
          size="lg"
          variant="on-dark"
          className="justify-self-start lg:col-span-3 lg:col-start-10 lg:justify-self-end"
        >
          {text.closing.cta}
        </ButtonLink>
      </Section>
    </>
  );
}
