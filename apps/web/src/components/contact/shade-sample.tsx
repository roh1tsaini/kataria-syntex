import { cn } from "@kataria-syntex/shared/cn";
import { YarnSwatch } from "@/components/shade/YarnSwatch";
import { shadeColorName } from "@/components/shade/shade-name";
import { StrandPaths } from "@/components/thread/thread-strand";
import { threadTones } from "@/components/thread/tones";
import { TextLink } from "@/components/ui/text-link";
import { copy } from "@/content/copy";
import { shadeColors } from "@/content/home-shades";
import { findShade } from "@/content/story-shades";

const text = copy.contact.form;

/**
 * The sample tied to the requirement slip: the real swatch for the shade
 * code typed or linked into the form, hanging from a short length of its own
 * yarn. An empty or unknown code shows an empty sample window and a way to
 * the shade card. The typed code in the form stays the source of truth.
 */
export function ShadeSample({
  code,
  className,
}: {
  code: string;
  className?: string;
}) {
  const typed = code.trim();
  const shade = typed ? findShade(typed) : undefined;
  return (
    <div className={cn("flex min-w-0 flex-col p-4 md:p-6", className)}>
      <p className="type-label text-ink-soft">{text.sampleLabel}</p>
      <div className="mt-3 flex min-w-0 items-start gap-4">
        <div className="relative w-20 shrink-0 pt-5 sm:w-24">
          {shade ? (
            <>
              <svg
                aria-hidden="true"
                focusable="false"
                viewBox="0 0 24 24"
                className="absolute top-0 left-1/2 h-6 w-6 -translate-x-1/2 overflow-visible"
              >
                <StrandPaths
                  tones={threadTones(shadeColors(shade))}
                  d="M12 -2C7 6 17 12 12 24"
                />
              </svg>
              <YarnSwatch
                colors={shadeColors(shade)}
                rowHeight={6}
                seed={shade.code}
                className="aspect-[4/5] w-full"
              />
            </>
          ) : (
            <span
              aria-hidden="true"
              className="block aspect-[4/5] w-full rounded-chip border-2 border-dashed border-line"
            />
          )}
        </div>
        <div className="min-w-0 pt-5">
          {shade ? (
            <>
              <p className="font-mono text-4xl leading-none tracking-tight break-words">
                {shade.code}
              </p>
              <p className="mt-2 text-sm text-ink-soft">
                {shadeColorName(shade.hex)}, {text.samplePage(shade.page)}
              </p>
              <TextLink
                href={`/shade-card?shade=${encodeURIComponent(shade.code)}`}
                className="mt-1 text-sm"
              >
                {text.sampleChange}
              </TextLink>
            </>
          ) : (
            <>
              <p className="text-sm text-pretty text-ink-soft">
                {typed ? text.sampleUnknown : text.sampleNone}
              </p>
              <TextLink href="/shade-card" className="mt-1 text-sm">
                {text.samplePick}
              </TextLink>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
