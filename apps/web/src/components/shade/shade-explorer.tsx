"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { shadePages, shades, type Shade } from "@kataria-syntex/shared/shades";
import { SwatchWall } from "@/components/shade/swatch-wall";
import { YarnSwatch } from "@/components/shade/YarnSwatch";
import { shadeColorName } from "@/components/shade/shade-name";
import { Button, ButtonLink } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { FilterChip } from "@/components/ui/filter-chip";
import { copy } from "@/content/copy";
import { useFlip } from "@/lib/use-flip";
import { useQueryParam } from "@/lib/use-query-param";

type ShadeEntry = Shade & {
  colors: string[];
  name: string;
  /** Lowercase code, color name and thread type, precomputed for search. */
  searchKey: string;
};

const entries: ShadeEntry[] = shades.map((shade) => {
  const name = shadeColorName(shade.hex);
  return {
    ...shade,
    colors: shade.colors ?? [shade.hex],
    name,
    searchKey:
      `${shade.code} ${name} ${shade.colors ? "melange" : ""}`.toLowerCase(),
  };
});
const byCode = new Map(entries.map((entry) => [entry.code, entry]));
const pageCounts = new Map(
  shadePages.map((page) => [
    page,
    entries.filter((entry) => entry.page === page).length,
  ]),
);

const text = copy.shadeCard;

const inquiryHref = (code: string) =>
  `/contact?shade=${encodeURIComponent(code)}`;

const tileLabel = (shade: Shade) =>
  text.tileLabel(shade.code, byCode.get(shade.code)?.name ?? "");

function ShadeFacts({ entry }: { entry: ShadeEntry }) {
  const rows = [
    [text.pageLabel, String(entry.page)],
    [
      text.threadLabel,
      entry.colors.length > 1
        ? text.melangeThread(entry.colors.length)
        : text.solidThread,
    ],
  ];
  return (
    <dl className="grid border-t border-dark-line">
      {rows.map(([label, value]) => (
        <div
          key={label}
          className="grid grid-cols-[6.5rem_1fr] gap-3 border-b border-dark-line py-2.5 text-[length:var(--text-body)]"
        >
          <dt className="text-on-dark-soft">{label}</dt>
          <dd className="font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The selected (or pointed-at) shade as a hank hung from a rail, with its
 * code set large, its facts and the inquiry action. Wide screens only; a
 * bar at the bottom of the screen does this job on phones.
 */
function Readout({
  selected,
  preview,
}: {
  selected: ShadeEntry | undefined;
  preview: ShadeEntry | null;
}) {
  const shown = preview ?? selected;
  return (
    <section
      aria-labelledby="shade-panel-title"
      className="sticky top-[calc(var(--spacing-header)+2rem)]"
    >
      <div className="flex items-baseline gap-3">
        <h2 id="shade-panel-title" className="type-label text-on-dark-soft">
          {text.selectedLabel}
        </h2>
        {preview ? (
          <span className="type-label text-dark-accent">
            {text.previewLabel}
          </span>
        ) : null}
      </div>
      <div className="mt-5 grid grid-cols-[minmax(0,8.5rem)_1fr] items-start gap-6 xl:grid-cols-[minmax(0,10rem)_1fr]">
        <div aria-hidden="true">
          <div className="relative z-10 h-2 rounded-full bg-on-dark" />
          <div className="-mt-1 px-1.5">
            {shown ? (
              <YarnSwatch
                colors={shown.colors}
                rowHeight={8}
                seed={shown.code}
                className="h-[min(20rem,38vh)] w-full rounded-t-[3px] rounded-b-[4.5rem]"
              />
            ) : (
              <span className="block h-[min(20rem,38vh)] w-full rounded-t-[3px] rounded-b-[4.5rem] border-2 border-dashed border-dark-line" />
            )}
          </div>
        </div>
        <div className="min-w-0 self-end pb-4">
          {shown ? (
            <>
              <p className="font-mono text-5xl leading-none tracking-tight break-all xl:text-6xl">
                {shown.code}
              </p>
              <p className="mt-3 text-on-dark-soft">{shown.name}</p>
            </>
          ) : (
            <p className="text-pretty text-on-dark-soft">{text.selectHint}</p>
          )}
        </div>
      </div>
      {shown ? (
        <div className="mt-6">
          <ShadeFacts entry={shown} />
        </div>
      ) : null}
      <div className="mt-8">
        {selected ? (
          <ButtonLink
            href={inquiryHref(selected.code)}
            variant="on-dark"
            size="lg"
          >
            {text.inquireCta}
          </ButtonLink>
        ) : (
          <ButtonLink href="/contact" variant="ghost" size="lg">
            {text.customShadeCta}
          </ButtonLink>
        )}
      </div>
      <p className="mt-8 max-w-sm text-sm text-on-dark-soft">
        {text.screenColorNote}
      </p>
    </section>
  );
}

/**
 * Shade explorer on the dark shade-card field: search by code or color,
 * filter by card page, and pick from the wall of every shade (SwatchWall:
 * one tab stop, arrow keys, Home and End). The pick lives in the `shade`
 * query value; the readout (or the phone bar) carries its code into an
 * inquiry. Pointing at a tile previews it in the readout.
 */
export function ShadeExplorer() {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<number | null>(null);
  const [preview, setPreview] = useState<Shade | null>(null);
  const [shadeParam, setShadeParam] = useQueryParam("shade");
  const searchRef = useRef<HTMLInputElement>(null);
  const selected = shadeParam ? byCode.get(shadeParam) : undefined;

  const visible = useMemo(() => {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    return entries.filter(
      (entry) =>
        (page === null || entry.page === page) &&
        tokens.every((token) => entry.searchKey.includes(token)),
    );
  }, [query, page]);
  const wall = useFlip<HTMLDivElement>([query, page]);

  const onSelect = useCallback(
    (shade: Shade) => {
      setShadeParam(shade.code);
      setPreview(null);
    },
    [setShadeParam],
  );

  const clearFilters = () => {
    setQuery("");
    setPage(null);
    searchRef.current?.focus();
  };

  return (
    <div className="grid gap-12 lg:grid-cols-12 lg:gap-x-8">
      <div className="hidden lg:col-span-4 lg:block">
        <Readout
          selected={selected}
          preview={preview ? (byCode.get(preview.code) ?? null) : null}
        />
      </div>

      <div className="min-w-0 lg:col-span-8">
        <p className="sr-only" aria-live="polite">
          {selected ? `${text.selectedLabel}: ${tileLabel(selected)}` : ""}
        </p>
        <div className="flex flex-col gap-5">
          <div className="max-w-md">
            <label
              htmlFor="shade-search"
              className="block text-[length:var(--text-body)] font-medium"
            >
              {text.searchLabel}
            </label>
            <div className="relative mt-2">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-on-dark-soft"
              />
              <input
                id="shade-search"
                ref={searchRef}
                type="search"
                inputMode="search"
                autoComplete="off"
                spellCheck={false}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={text.searchPlaceholder}
                className="h-12 w-full rounded-full border border-dark-line bg-transparent pr-12 pl-11 text-base text-on-dark transition-colors duration-200 placeholder:text-on-dark-soft focus-visible:border-dark-accent focus-visible:ring-[3px] focus-visible:ring-dark-accent/25 focus-visible:outline-none [&::-webkit-search-cancel-button]:appearance-none"
              />
              {query ? (
                <button
                  type="button"
                  aria-label={text.clearSearch}
                  onClick={() => {
                    // The button goes away with the text, so the caret
                    // returns to the field it cleared.
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                  className="absolute top-0.5 right-0.5 inline-flex size-11 items-center justify-center rounded-full text-on-dark-soft transition-colors duration-200 hover:text-on-dark"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              ) : null}
            </div>
          </div>

          <div
            role="group"
            aria-label={text.filterLabel}
            className="flex flex-wrap gap-2"
          >
            <FilterChip
              tone="dark"
              pressed={page === null}
              onClick={() => setPage(null)}
            >
              {text.allPagesLabel}
            </FilterChip>
            {shadePages.map((number) => (
              <FilterChip
                key={number}
                tone="dark"
                pressed={page === number}
                count={pageCounts.get(number)}
                onClick={() => setPage(number)}
              >
                {text.pagePrefix} {number}
              </FilterChip>
            ))}
          </div>

          <div className="flex flex-col gap-1 border-t border-dark-line pt-4 sm:flex-row sm:justify-between sm:gap-6">
            <p
              aria-live="polite"
              className="text-[length:var(--text-body)] font-medium"
            >
              {text.resultCount(visible.length)}
            </p>
            <p className="text-sm text-on-dark-soft">{text.hint}</p>
          </div>
        </div>

        <h2 className="sr-only">{text.gridLabel}</h2>
        {visible.length > 0 ? (
          <SwatchWall
            shades={visible}
            selected={selected?.code ?? ""}
            onSelect={onSelect}
            onPreview={setPreview}
            label={text.gridLabel}
            tileLabel={tileLabel}
            codes="always"
            wallRef={wall}
            className="mt-6 grid-cols-5 gap-x-1 gap-y-1.5 text-on-dark sm:grid-cols-7 sm:gap-x-1.5 sm:gap-y-2 md:grid-cols-8 xl:grid-cols-10"
          />
        ) : (
          <div className="mt-6 rounded-card border border-dark-line px-6 py-12 text-center">
            <p className="mx-auto max-w-md text-pretty text-on-dark-soft">
              {text.emptyState}
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Button variant="ghost" onClick={clearFilters}>
                {text.clearSearch}
              </Button>
              <ButtonLink href="/contact" variant="on-dark">
                {text.customShadeCta}
              </ButtonLink>
            </div>
          </div>
        )}

        <p className="mt-8 text-sm text-on-dark-soft lg:hidden">
          {text.screenColorNote}
        </p>

        {/* Room for the phone selection bar so it never covers the last row. */}
        {selected ? (
          <div aria-hidden="true" className="h-24 lg:hidden" />
        ) : null}
      </div>

      {selected ? (
        <section
          aria-labelledby="shade-bar-title"
          data-shade-bar
          data-surface="dark"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-dark-line bg-dark text-on-dark shadow-float lg:hidden"
        >
          <Container className="flex items-center gap-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <h2 id="shade-bar-title" className="sr-only">
              {text.selectedLabel}
            </h2>
            <YarnSwatch
              colors={selected.colors}
              rowHeight={6}
              seed={selected.code}
              className="h-12 w-10 shrink-0 rounded-b-[1.25rem]"
            />
            <div className="min-w-0 flex-1">
              <p className="font-mono text-xl leading-tight">{selected.code}</p>
              <p className="truncate text-sm text-on-dark-soft">
                {selected.name}
              </p>
            </div>
            <ButtonLink href={inquiryHref(selected.code)} variant="on-dark">
              {text.inquireCta}
            </ButtonLink>
          </Container>
        </section>
      ) : null}
    </div>
  );
}
