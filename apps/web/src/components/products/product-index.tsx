"use client";

import { memo } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { products } from "@kataria-syntex/shared/products";
import { shadeBand } from "@kataria-syntex/shared/shades";
import {
  activeGroup,
  familyGroups,
  indexNumber,
  type FamilyGroup,
} from "@/components/products/catalog";
import { HankStrip } from "@/components/products/hank-strip";
import { ProductImage } from "@/components/products/product-image";
import { ThreadRule } from "@/components/thread/thread-rule";
import { TextLink } from "@/components/ui/text-link";
import { copy } from "@/content/copy";
import { useFlip } from "@/lib/use-flip";
import { useQueryParam } from "@/lib/use-query-param";

const text = copy.products;

/** Spec rows shown in the index: denier or count, yarn and form. */
const INDEX_SPEC_ROWS = 3;

/** Only the leading above-the-fold photo loads with priority. */
const leadingGroup = familyGroups[0]?.key;

/** Real dyed shades hung under the index, linked to the shade card. */
const stripShades = shadeBand(9);

function ShadeStrip() {
  return (
    <figure className="mt-14 border-t-2 border-ink pt-8">
      <HankStrip shades={stripShades} className="text-ink" />
      <figcaption className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-ink-soft">{text.shadeStrip}</span>
        <TextLink href="/shade-card">{text.shadeStripLink}</TextLink>
      </figcaption>
    </figure>
  );
}

/** One yarn as an index row; the name link covers the whole row. */
const YarnRow = memo(function YarnRow({
  product,
}: {
  product: FamilyGroup["items"][number];
}) {
  return (
    <li>
      <article className="group relative grid gap-x-8 gap-y-4 border-b border-line py-7 transition-colors duration-200 has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-accent md:grid-cols-12 md:py-9">
        <p className="font-mono text-[13px] text-ink-soft md:col-span-2 md:pt-2">
          {product.reference}
        </p>
        <div className="md:col-span-10 lg:col-span-5">
          <h3 className="type-display-3 transition-colors duration-200 group-hover:text-accent">
            <Link
              href={`/products/${product.slug}`}
              className="after:absolute after:inset-0 focus-visible:outline-none"
            >
              {product.name}
            </Link>
          </h3>
          <p className="mt-2 max-w-md text-pretty text-ink-soft">
            {product.headline}
          </p>
        </div>
        <dl className="grid gap-x-4 gap-y-1.5 text-[length:var(--text-body)] md:col-span-10 md:col-start-3 lg:col-span-4 lg:col-start-auto lg:pt-2">
          {product.specs.slice(0, INDEX_SPEC_ROWS).map((spec) => (
            <div key={spec.label} className="grid grid-cols-[7.5rem_1fr] gap-3">
              <dt className="text-ink-soft">{spec.label}</dt>
              <dd className="font-medium">{spec.value}</dd>
            </div>
          ))}
        </dl>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-7 right-0 inline-flex size-11 items-center justify-center rounded-full border-[1.5px] border-ink transition-[background-color,color,translate] duration-200 ease-out group-hover:translate-x-1 group-hover:bg-ink group-hover:text-bg md:top-9 lg:static lg:col-span-1 lg:justify-self-end"
        >
          <ArrowRight className="size-5" />
        </span>
      </article>
    </li>
  );
});

/**
 * The yarn range as a printed index, one block per yarn family: number,
 * display heading, a large real photo and every quality as a spec row. The
 * `type` query value (set by ProductFilter) narrows it to one family, and
 * the remaining family glides into place (useFlip). The exported HTML lists
 * every yarn.
 */
export function ProductIndex() {
  const [type] = useQueryParam("type");
  const active = activeGroup(type);
  const visible = active ? [active] : familyGroups;
  const list = useFlip<HTMLDivElement>([active?.key ?? null]);

  return (
    <div ref={list}>
      {visible.map((group, position) => {
        const number = indexNumber(familyGroups.indexOf(group));
        const lead = group.items[0];
        return (
          <section
            key={group.key}
            id={group.key}
            data-flip-id={group.key}
            aria-labelledby={`${group.key}-heading`}
            className="relative pt-16 pb-6 first:pt-14 md:pt-24 md:first:pt-20"
          >
            {position > 0 ? (
              <ThreadRule className="absolute inset-x-0 top-0" />
            ) : null}
            <div className="grid gap-10 lg:grid-cols-12 lg:gap-x-8">
              <div className="lg:col-span-5">
                <p className="flex items-center gap-3 text-ink-soft">
                  <span className="font-mono text-sm">{number}</span>
                  <span aria-hidden="true" className="h-px w-8 bg-ink-soft" />
                  <span className="text-sm">
                    {text.yarnCount(group.items.length)}
                  </span>
                </p>
                <h2 id={`${group.key}-heading`} className="mt-5 type-display-2">
                  {group.label}
                </h2>
                <p className="mt-5 max-w-md type-lede text-ink-soft">
                  {text.groups[group.family]}
                </p>
              </div>
              <div className="relative aspect-[16/10] overflow-hidden rounded-card bg-surface lg:col-span-7">
                {lead ? (
                  <ProductImage
                    product={lead}
                    priority={group.key === leadingGroup}
                    sizes="(min-width: 1360px) 750px, (min-width: 1024px) 55vw, 100vw"
                    className="absolute inset-0 size-full object-cover"
                  />
                ) : null}
              </div>
            </div>
            <ul className="mt-12 border-t-2 border-ink md:mt-16">
              {group.items.map((product) => (
                <YarnRow key={product.slug} product={product} />
              ))}
            </ul>
          </section>
        );
      })}
      <ShadeStrip />
    </div>
  );
}
