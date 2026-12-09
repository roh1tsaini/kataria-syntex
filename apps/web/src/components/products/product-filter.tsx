"use client";

import { cn } from "@kataria-syntex/shared/cn";
import { products } from "@kataria-syntex/shared/products";
import {
  activeGroup,
  familyGroups,
  indexNumber,
} from "@/components/products/catalog";
import { copy } from "@/content/copy";
import { useQueryParam } from "@/lib/use-query-param";

const text = copy.products;

const row =
  "group/row flex min-h-14 w-full items-center gap-3 border-b border-line px-3 text-left transition-colors duration-200 select-none lg:min-h-16 lg:px-4";

/**
 * The yarn range's contents, which is also its filter: one row per yarn
 * family plus the whole range. The pressed row fills with ink. The choice
 * lives in the `type` query value, shared with ProductIndex.
 */
export function ProductFilter({ className }: { className?: string }) {
  const [type, setType] = useQueryParam("type");
  const active = activeGroup(type);

  const options = [
    { key: null, label: text.allLabel, number: "00", count: products.length },
    ...familyGroups.map((group, index) => ({
      key: group.key,
      label: group.label,
      number: indexNumber(index),
      count: group.items.length,
    })),
  ];

  return (
    <div className={className}>
      <div
        role="group"
        aria-label={text.filterLabel}
        className="grid grid-cols-2 border-t-2 border-ink lg:grid-cols-1"
      >
        {options.map((option, index) => {
          const pressed = (active?.key ?? null) === option.key;
          return (
            <button
              key={option.label}
              type="button"
              aria-pressed={pressed}
              onClick={() => setType(option.key)}
              className={cn(
                row,
                index % 2 === 0 && "max-lg:border-r",
                pressed
                  ? "bg-ink text-bg"
                  : "text-ink hover:bg-surface hover:text-accent",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "hidden font-mono text-xs sm:inline",
                  pressed ? "text-bg/70" : "text-ink-soft",
                )}
              >
                {option.number}
              </span>
              <span className="min-w-0 flex-1 font-display text-lg leading-tight font-bold tracking-tight sm:text-xl lg:text-2xl">
                {option.label}
              </span>
              <span
                className={cn(
                  "font-mono text-sm tnum",
                  pressed ? "text-bg/70" : "text-ink-soft",
                )}
              >
                {option.count}
              </span>
            </button>
          );
        })}
      </div>
      <p aria-live="polite" className="mt-3 text-sm text-ink-soft">
        {text.resultCount(active ? active.items.length : products.length)}
      </p>
    </div>
  );
}
