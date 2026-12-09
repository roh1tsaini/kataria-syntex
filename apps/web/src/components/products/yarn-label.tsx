import type { YarnProduct } from "@kataria-syntex/shared/products";
import { StrandPaths } from "@/components/thread/thread-strand";
import { threadTones } from "@/components/thread/tones";
import { copy } from "@/content/copy";
import { shadeColors, threadShade } from "@/content/home-shades";
import { site } from "@/content/site";

const tones = threadTones(threadShade ? shadeColors(threadShade) : []);
const text = copy.products.detail;

/**
 * A yarn's specifications as a swing tag: a heavy ink border, the code set
 * large like a cone label, every spec in a ruled cell, and a strand rising
 * from the punched hole to the thread rule that closes the page head. Sized
 * for a Section with `space="lg"`. The strand is decorative.
 */
export function YarnLabel({
  product,
  headingId,
}: {
  product: YarnProduct;
  headingId: string;
}) {
  return (
    <div className="relative pt-14 sm:pt-16">
      <div className="relative rounded-panel border-2 border-ink bg-surface">
        <div className="flex items-start justify-between gap-6 px-5 pt-5 sm:px-8 sm:pt-7">
          <h2 id={headingId} className="type-label text-ink-soft">
            {text.specsHeading}
          </h2>
          <span
            aria-hidden="true"
            className="relative -mt-1 mr-2 size-6 shrink-0 rounded-full border-2 border-ink bg-bg sm:mr-6"
          >
            <svg
              focusable="false"
              viewBox="0 0 200 120"
              preserveAspectRatio="none"
              className="pointer-events-none absolute right-1/2 bottom-1/2 h-[10.25rem] w-44 overflow-visible sm:h-[10.75rem] sm:w-64 md:h-[13.25rem] lg:h-[15.25rem] lg:w-80"
            >
              <StrandPaths
                tones={tones}
                d="M200 120C206 70 168 44 118 30S52 6 -20 0"
              />
            </svg>
          </span>
        </div>
        <div className="px-5 pt-4 pb-6 sm:px-8 sm:pb-8">
          <p className="font-mono text-4xl leading-none tracking-tight sm:text-6xl">
            {product.reference}
          </p>
          <p className="mt-3 font-display text-xl font-bold tracking-tight sm:text-2xl">
            {product.name}
          </p>
        </div>
        <dl className="grid border-t-2 border-ink sm:grid-cols-2">
          {product.specs.map((spec, index) => (
            <div
              key={spec.label}
              className={
                index % 2 === 0
                  ? "border-b border-line px-5 py-4 sm:border-r sm:px-8 sm:py-5"
                  : "border-b border-line px-5 py-4 sm:px-8 sm:py-5"
              }
            >
              <dt className="type-label text-ink-soft">{spec.label}</dt>
              <dd className="mt-1.5 text-lg font-semibold text-pretty">
                {spec.value}
              </dd>
            </div>
          ))}
        </dl>
        <p className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-4 text-sm text-ink-soft sm:px-8">
          <span>
            {text.labelMaker} {site.name}
          </span>
          <span>{site.base}</span>
        </p>
      </div>
    </div>
  );
}
