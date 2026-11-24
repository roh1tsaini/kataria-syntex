import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { products, type YarnProduct } from "@kataria-syntex/shared";
import { ProductImage } from "@/components/products/product-image";
import { ThreadAnchor } from "@/components/thread/thread-anchor";
import { Reveal } from "@/components/ui/reveal";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { TextLink } from "@/components/ui/text-link";
import { copy } from "@/content/copy";
import { cn } from "@kataria-syntex/shared";

type Category = YarnProduct["category"];

/** The range by fibre group, each with its real photo and its yarns. */
const groups = (["Cotton", "Polyester", "Dyed"] as const satisfies Category[])
  .map((category) => ({
    category,
    items: products.filter((product) => product.category === category),
  }))
  .filter((group) => group.items.length > 0);

/**
 * The yarn range as an index: one row per fibre group with its photo,
 * alternating sides, and every yarn linked to its page. The thread runs
 * down the left lane beside it.
 */
export function RangePreview() {
  const { range } = copy.home;
  return (
    <Section wide lane space="lg" aria-labelledby="range-heading">
      <ThreadAnchor className="top-20 hidden lane-start lg:block" />
      <ThreadAnchor className="top-44 hidden lane-start lg:block" />
      <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <Reveal>
          <SectionHeading
            id="range-heading"
            size="display"
            title={range.heading}
            intro={range.intro}
          />
        </Reveal>
        <Reveal delay={70} className="shrink-0">
          <TextLink href="/products">{range.cta}</TextLink>
        </Reveal>
      </div>

      <div className="mt-14 border-t border-ink lg:mt-20">
        {groups.map((group, index) => {
          const flip = index % 2 === 1;
          const lead = group.items[0];
          return (
            <Reveal
              key={group.category}
              className="grid gap-8 border-b border-line py-10 lg:grid-cols-12 lg:gap-x-8 lg:py-14"
            >
              <div
                className={cn(
                  "relative aspect-[16/10] overflow-hidden rounded-card bg-surface sm:max-lg:max-w-md lg:col-span-4 lg:row-start-1",
                  flip && "lg:col-start-9",
                )}
              >
                {lead ? (
                  <ProductImage
                    product={lead}
                    sizes="(min-width: 1024px) 420px, 100vw"
                    className="absolute inset-0 size-full object-cover"
                  />
                ) : null}
              </div>
              <div
                className={cn(
                  "lg:col-span-7 lg:row-start-1",
                  flip ? "lg:col-start-1" : "lg:col-start-6",
                )}
              >
                <h3 className="type-display-3">
                  {group.category} {range.groupSuffix}
                </h3>
                <p className="mt-3 text-pretty text-ink-soft">
                  {range.groups[group.category]}
                </p>
                <ul className="mt-6 border-t border-line">
                  {group.items.map((product) => (
                    <li key={product.slug}>
                      <Link
                        href={`/products/${product.slug}`}
                        className="group flex min-h-11 items-center justify-between gap-6 border-b border-line py-5"
                      >
                        <span>
                          <span className="block heading-card transition-colors duration-200 group-hover:text-accent">
                            {product.name}
                          </span>
                          <span className="mt-1 block text-pretty text-ink-soft">
                            {product.headline}
                          </span>
                        </span>
                        <ArrowRight
                          aria-hidden="true"
                          className="size-5 shrink-0 transition-transform duration-200 ease-out group-hover:translate-x-1"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>
          );
        })}
      </div>
      <ThreadAnchor className="bottom-0 lane-start" />
    </Section>
  );
}
