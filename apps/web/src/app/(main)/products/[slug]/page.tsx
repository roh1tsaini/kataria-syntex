import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { getProduct, products, shadeBand } from "@kataria-syntex/shared";
import { HankStrip } from "@/components/products/hank-strip";
import { ProductImage } from "@/components/products/product-image";
import { YarnLabel } from "@/components/products/yarn-label";
import { ThreadRule } from "@/components/thread/thread-rule";
import { ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { Section } from "@/components/ui/section";
import { TextLink } from "@/components/ui/text-link";
import { copy } from "@/content/copy";
import { site } from "@/content/site";

export const dynamicParams = false;

export function generateStaticParams() {
  return products.map((product) => ({ slug: product.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const product = getProduct(slug);
  if (!product) return {};
  return {
    title: product.name,
    description: product.description,
    alternates: {
      canonical: `/products/${product.slug}`,
    },
    openGraph: {
      title: `${product.name} | ${site.name}`,
      description: product.description,
      type: "article",
      images: [
        {
          url: product.image,
          alt: product.imageAlt,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: `${product.name} | ${site.name}`,
      description: product.description,
      images: [product.image],
    },
  };
}

/** Real shades hung under a dyed yarn, linked to the shade card. */
const dyedShades = shadeBand(11);

/**
 * A yarn's sheet: the name set large beside its photo, the specifications
 * as a swing tag on the site thread, its uses, the shade card for dyed
 * yarns, the rest of the range and a closing inquiry for this yarn.
 */
export default async function ProductPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const product = getProduct(slug);
  if (!product) notFound();

  const { detail } = copy.products;
  const inquiryHref = `/contact?product=${encodeURIComponent(product.slug)}`;
  const others = products.filter((other) => other.slug !== product.slug);
  const dyed = product.category === "Dyed";

  // No offer: the site publishes inquiries and direct quotes and has no
  // public price or live stock, so price and availability claims are left out.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.description,
    image: `${site.url}${product.image}`,
    category: product.category,
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <header className="relative">
        <Container wide className="pt-4 pb-20 md:pt-6 lg:pb-24">
          <Link
            href="/products"
            className="-ml-1 inline-flex min-h-11 items-center gap-2 px-1 text-[0.9375rem] font-semibold text-accent transition-colors duration-200 hover:text-accent-hover"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            {detail.backLink}
          </Link>
          <div className="mt-8 grid gap-12 lg:mt-10 lg:grid-cols-12 lg:gap-x-8">
            <div className="lg:col-span-7 lg:pt-6">
              <p className="ks-enter flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft md:text-base">
                <span className="font-mono">{product.code}</span>
                <span aria-hidden="true" className="h-px w-8 bg-ink-soft" />
                <span>
                  {product.category} {copy.products.groupSuffix}
                </span>
              </p>
              <h1
                className="ks-enter mt-6 type-display-1"
                style={{ animationDelay: "60ms" }}
              >
                {product.name}
              </h1>
              <p
                className="ks-enter mt-8 max-w-xl type-lede"
                style={{ animationDelay: "120ms" }}
              >
                {product.headline}
              </p>
              <p
                className="ks-enter mt-4 max-w-xl text-pretty text-ink-soft"
                style={{ animationDelay: "120ms" }}
              >
                {product.description}
              </p>
              <div
                className="ks-enter mt-10 flex flex-wrap gap-3"
                style={{ animationDelay: "180ms" }}
              >
                <ButtonLink href={inquiryHref} size="lg">
                  {copy.products.inquireCta}
                </ButtonLink>
                {dyed ? (
                  <ButtonLink href="/shade-card" variant="ghost" size="lg">
                    {detail.matchShadeCta}
                  </ButtonLink>
                ) : null}
              </div>
            </div>
            <figure className="lg:col-span-5 lg:self-end">
              <div className="aspect-[4/3] overflow-hidden rounded-card bg-surface sm:max-lg:max-w-xl lg:aspect-[4/5]">
                <ProductImage
                  product={product}
                  priority
                  sizes="(min-width: 1360px) 530px, (min-width: 1024px) 40vw, 100vw"
                  className="size-full object-cover"
                />
              </div>
              <figcaption className="mt-3 max-w-md text-sm text-ink-soft">
                {copy.products.colorNote}
              </figcaption>
            </figure>
          </div>
        </Container>
        <ThreadRule className="absolute inset-x-0 bottom-0" />
      </header>

      <Section
        wide
        space="lg"
        aria-labelledby="specs-heading"
        containerClassName="grid gap-16 lg:grid-cols-12 lg:gap-x-8"
      >
        <div className="lg:col-span-7">
          <YarnLabel product={product} headingId="specs-heading" />
        </div>
        <section
          aria-labelledby="uses-heading"
          className="lg:col-span-4 lg:col-start-9 lg:pt-16"
        >
          <h2 id="uses-heading" className="type-display-3">
            {detail.applicationsHeading}
          </h2>
          <ul className="mt-8 border-t-2 border-ink">
            {product.applications.map((use, index) => (
              <li
                key={use}
                className="flex min-h-14 items-baseline gap-4 border-b border-line py-3"
              >
                <span
                  aria-hidden="true"
                  className="font-mono text-xs text-ink-soft"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="font-display text-xl font-bold tracking-tight md:text-2xl">
                  {use}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </Section>

      {dyed ? (
        <Section
          tone="dark"
          wide
          space="lg"
          aria-labelledby="shades-heading"
          containerClassName="grid gap-12 lg:grid-cols-12 lg:items-end lg:gap-x-8"
        >
          <div className="lg:col-span-5">
            <h2 id="shades-heading" className="type-display-2">
              {detail.shadesHeading}
            </h2>
            <p className="mt-6 max-w-md type-lede text-on-dark-soft">
              {detail.shadesBody}
            </p>
            <TextLink href="/shade-card" className="mt-6">
              {detail.matchShadeCta}
            </TextLink>
          </div>
          <HankStrip
            shades={dyedShades}
            className="min-w-0 overflow-hidden text-on-dark [--hank-h:clamp(9rem,26vw,20rem)] [--hank-w:clamp(1.25rem,5.2vw,3.75rem)] lg:col-span-7 lg:[--hank-w:clamp(2rem,3.6vw,3.75rem)]"
          />
        </Section>
      ) : null}

      <Section wide aria-labelledby="other-heading">
        <h2 id="other-heading" className="type-display-3">
          {detail.otherHeading}
        </h2>
        <ul className="mt-8 grid border-t-2 border-ink sm:grid-cols-2 lg:grid-cols-5">
          {others.map((other) => (
            <li
              key={other.slug}
              className="border-b border-line sm:max-lg:odd:border-r lg:not-last:border-r"
            >
              <Link
                href={`/products/${other.slug}`}
                className="group flex h-full min-h-28 flex-col justify-between gap-6 p-4 transition-colors duration-200 hover:bg-surface lg:min-h-44 lg:p-5"
              >
                <span className="font-mono text-xs text-ink-soft">
                  {other.code}
                </span>
                <span className="flex items-end justify-between gap-3">
                  <span className="font-display text-xl leading-tight font-bold tracking-tight transition-colors duration-200 group-hover:text-accent lg:text-2xl">
                    {other.name}
                  </span>
                  <ArrowRight
                    aria-hidden="true"
                    className="size-5 shrink-0 transition-transform duration-200 ease-out group-hover:translate-x-1"
                  />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        tone={dyed ? "surface" : "dark"}
        wide
        space="lg"
        aria-labelledby="inquire-heading"
        containerClassName="grid gap-10 lg:grid-cols-12 lg:items-end lg:gap-x-8"
      >
        <div className="lg:col-span-8">
          <h2 id="inquire-heading" className="type-display-2">
            {detail.inquireHeading}
          </h2>
          <p className="mt-6 max-w-xl type-lede text-ink-soft in-data-[surface=dark]:text-on-dark-soft">
            {detail.inquireBody}
          </p>
        </div>
        <ButtonLink
          href={inquiryHref}
          size="lg"
          variant={dyed ? "primary" : "on-dark"}
          className="justify-self-start lg:col-span-3 lg:col-start-10 lg:justify-self-end"
        >
          {copy.products.inquireCta}
        </ButtonLink>
      </Section>
    </>
  );
}
