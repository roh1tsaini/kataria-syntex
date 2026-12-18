import type { CSSProperties } from "react";
import { APP_BRAND } from "@kataria-syntex/shared/business";
import { cn } from "@/ui/lib/cn";
import "./shell-frame.css";

/** The letters of `threads.` between the leading `t` and the trailing dot. */
const WORDMARK_MID = ["h", "r", "e", "a", "d", "s"] as const;

/**
 * The app's lowercase wordmark: `threads.` at rest, `t.` once the sidebar
 * collapses. There is no separate logo mark; the wordmark is the brand.
 *
 * The middle letters ride one grid column that animates between `1fr` and
 * `0fr`, so the trailing dot glides up beside the `t`: opening travels on
 * `--duration-navigation` (220ms) while closing tucks the middle letters on
 * `--duration-morph-exit` (120ms, `--ease-exit`). Each letter also fades and
 * shifts on its own staggered delay (`--char-i`), which reads as the word
 * weaving shut rather than clipping, and every moving part is opacity or
 * transform beside that one small grid track: no JS timers, no layout reads.
 * Reduced motion drops the transitions for an instant swap.
 *
 * The whole mark is one `img` role with a single label, so a screen reader
 * reads "threads." instead of spelling out six hidden spans.
 */
export function ThreadsWordmark({
  collapsed = false,
  className,
}: {
  collapsed?: boolean;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={collapsed ? APP_BRAND.compactMark : APP_BRAND.wordmark}
      className={cn("threads-wordmark", className)}
    >
      <span className="threads-mark-t" aria-hidden="true">
        t
      </span>
      <span
        className="threads-mark-mid-wrap"
        data-collapsed={collapsed ? "true" : "false"}
        aria-hidden="true"
      >
        <span className="threads-mark-mid">
          {WORDMARK_MID.map((letter, index) => (
            <span
              key={letter}
              className="threads-mark-char"
              style={{ "--char-i": index } as CSSProperties}
            >
              {letter}
            </span>
          ))}
        </span>
      </span>
      <span className="threads-mark-dot" aria-hidden="true">
        .
      </span>
    </span>
  );
}

/** One-line lockup: the wordmark alone (sign-in, downloads, scan approval). */
export function BrandLockup() {
  return (
    <div className="brand-lockup">
      <ThreadsWordmark className="brand-lockup-name" />
    </div>
  );
}
