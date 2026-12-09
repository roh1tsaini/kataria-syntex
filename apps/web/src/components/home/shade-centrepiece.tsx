"use client";

import { useCallback, useState } from "react";
import type { Shade } from "@kataria-syntex/shared/shades";
import { SwatchWall } from "@/components/shade/swatch-wall";
import { YarnSwatch } from "@/components/shade/YarnSwatch";
import { shadeColorName } from "@/components/shade/shade-name";
import { ButtonLink } from "@/components/ui/button";
import { TextLink } from "@/components/ui/text-link";
import { copy } from "@/content/copy";
import { shadeColors, wallDefault, wallShades } from "@/content/home-shades";

const tileLabel = (shade: Shade) =>
  copy.home.shades.tileLabel(shade.code, shadeColorName(shade.hex));

/**
 * The home shade card: a readout of one shade and the wall of real shades
 * beside it. Pointing previews a shade, tapping or arrow keys select it,
 * and the readout carries the selected code into an inquiry. Renders two
 * grid items for the parent section grid.
 */
export function ShadeCentrepiece() {
  const { shades: text } = copy.home;
  const [selected, setSelected] = useState<Shade>(wallDefault);
  const [preview, setPreview] = useState<Shade | null>(null);
  const shown = preview ?? selected;
  const onSelect = useCallback((shade: Shade) => {
    setSelected(shade);
    setPreview(null);
  }, []);

  return (
    <>
      <div className="max-lg:order-last lg:col-span-5 lg:col-start-8 lg:row-start-1 lg:self-end">
        <p className="sr-only" aria-live="polite">
          {text.selectedLabel}: {tileLabel(selected)}
        </p>
        <div className="grid grid-cols-[minmax(0,7rem)_1fr] items-end gap-5 sm:grid-cols-[minmax(0,10rem)_1fr]">
          <YarnSwatch
            colors={shadeColors(shown)}
            rowHeight={8}
            seed={shown.code}
            className="aspect-[4/5] w-full"
          />
          <div className="min-w-0">
            <p
              className={`type-label text-on-dark-soft ${preview ? "invisible" : ""}`}
            >
              {text.selectedLabel}
            </p>
            <p className="mt-2 font-mono text-5xl leading-none tracking-tight md:text-6xl">
              {shown.code}
            </p>
            <p className="mt-3 text-on-dark-soft">
              {shadeColorName(shown.hex)},{" "}
              {copy.shadeCard.pageLabel.toLowerCase()}{" "}
              <span className="tnum">{shown.page}</span>
            </p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
          <ButtonLink
            href={`/contact?shade=${encodeURIComponent(selected.code)}`}
            variant="on-dark"
          >
            {text.useShade} {selected.code}
          </ButtonLink>
          <TextLink
            href={`/shade-card?shade=${encodeURIComponent(selected.code)}`}
          >
            {text.openInCard}
          </TextLink>
        </div>
      </div>
      <SwatchWall
        shades={wallShades}
        selected={selected.code}
        onSelect={onSelect}
        onPreview={setPreview}
        label={text.wallLabel}
        tileLabel={tileLabel}
        className="grid-cols-6 text-on-dark sm:grid-cols-9 lg:col-span-12 lg:grid-cols-13"
      />
    </>
  );
}
