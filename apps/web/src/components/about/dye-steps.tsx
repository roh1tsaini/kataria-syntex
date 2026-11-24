import { YarnSwatch } from "@/components/shade/YarnSwatch";
import { shadeColors } from "@/content/home-shades";
import { dyeShade } from "@/content/story-shades";

/**
 * Job-work dyeing in three steps, each larger than the last: the shade
 * code as it appears on the card, a small lab dip sent for approval and the
 * bulk lot as a full hank. One real shade throughout. Sits on the dark band.
 */
export function DyeSteps({
  label,
  stages,
}: {
  label: string;
  stages: readonly [string, string, string];
}) {
  const colors = shadeColors(dyeShade);
  const [code, labDip, bulk] = stages;
  return (
    <figure>
      <figcaption className="type-label text-on-dark-soft">{label}</figcaption>
      <ol className="mt-6 grid grid-cols-[1fr_1fr_1.25fr] items-end gap-4 border-b border-dark-line pb-6 sm:gap-8">
        <li>
          <span className="flex aspect-[4/5] w-full flex-col justify-between rounded-chip border border-dark-line p-3 sm:p-4">
            <span
              aria-hidden="true"
              className="block size-5 rounded-[3px] yarn-swatch yarn-swatch-tint sm:size-7"
              style={{ backgroundColor: dyeShade.hex }}
            />
            <span className="font-mono text-3xl leading-none tracking-tight sm:text-5xl lg:text-6xl">
              {dyeShade.code}
            </span>
          </span>
          <span className="mt-3 block text-sm text-on-dark-soft">{code}</span>
        </li>
        <li>
          <YarnSwatch
            colors={colors}
            rowHeight={5}
            seed={`${dyeShade.code}-dip`}
            className="aspect-square w-3/5"
          />
          <span className="mt-3 block text-sm text-on-dark-soft">{labDip}</span>
        </li>
        <li>
          <YarnSwatch
            colors={colors}
            rowHeight={8}
            seed={dyeShade.code}
            className="aspect-[3/5] w-full rounded-t-[4px] rounded-b-[40%]"
          />
          <span className="mt-3 block text-sm text-on-dark-soft">{bulk}</span>
        </li>
      </ol>
    </figure>
  );
}
