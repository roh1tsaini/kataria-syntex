import type { CSSProperties } from "react";
import { APP_BRAND } from "@kataria-syntex/shared/business";
import { cn } from "@/ui/lib/cn";
import "./shell-frame.css";

/** The letters of `threads.` between the leading `t` and the trailing dot. */
const WORDMARK_MID = ["h", "r", "e", "a", "d", "s"] as const;

/**
 * The app's lowercase wordmark: `threads.` in Comfortaa at weight 700. There
 * is no separate logo mark; the wordmark is the brand. The phone drawer
 * weaves the middle letters in on its open beat through `--char-i`; the wide
 * sidebar always paints the full mark.
 *
 * The whole mark is one `img` role with a single label, so a screen reader
 * reads "threads." instead of spelling out six hidden spans.
 */
export function ThreadsWordmark({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label={APP_BRAND.wordmark}
      className={cn("threads-wordmark", className)}
    >
      <span className="threads-mark-t" aria-hidden="true">
        t
      </span>
      <span className="threads-mark-mid-wrap" aria-hidden="true">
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
