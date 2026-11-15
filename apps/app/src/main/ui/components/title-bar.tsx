import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { desktopWindow } from "@/lib/platform";
import { friendlyError, toastError } from "@kataria-syntex/app-core";
import { cn } from "@/ui/lib/cn";

/** Electron resolves overlapping drag regions in DOM order. Keep the root
 * strip first and nest every interactive control inside a no-drag region;
 * z-index does not determine which region wins. */

export const dragStyle = { WebkitAppRegion: "drag" } as CSSProperties;
export const noDragStyle = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** Caption glyphs use the same native window-control geometry on every route. */
function CaptionGlyph({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1}
      className="size-4"
    >
      {children}
    </svg>
  );
}

function ControlButton({
  label,
  destructive,
  onClick,
  children,
}: {
  label: string;
  destructive?: boolean;
  onClick: () => Promise<unknown>;
  children: ReactNode;
}) {
  // Caption controls meet the window edge and use the native chrome tokens.
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() =>
        void onClick().catch((error: unknown) =>
          toastError("Window action failed", friendlyError(error)),
        )
      }
      className={cn(
        // Caption geometry: 36px tall at the window edge; the
        // coarse-pointer 44px floor grows the touch target from below.
        "grid h-(--wc-btn-h) w-(--wc-btn-w) touch-44 shrink-0 place-items-center",
        "text-[var(--wc-icon)] transition-colors duration-(--duration-fast) ease-(--ease-out)",
        "hover:bg-[var(--wc-hover)] active:bg-[var(--wc-active)]",
        "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        // Windows close-button red, full bleed to the corner
        destructive &&
          "hover:bg-wc-close-hover hover:text-wc-close-foreground active:bg-wc-close-active active:text-wc-close-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** The window's base drag rect, across the app-bar height. Rendered FIRST in
 * the App root — that position is the whole correctness argument: every other
 * app-region surface (sidebar brand row, header, overlays,
 * window controls) is a descendant or a later sibling, so last-rect-wins
 * always resolves onto that surface and never leaves a control stranded under
 * the strip. Electron-only, and `hidden` from print. */
export function ChromeDragStrip() {
  const win = desktopWindow();
  if (!win) return null;
  return (
    <div
      className="fixed inset-x-0 top-0 z-20 h-(--app-bar-h) print:hidden"
      style={dragStyle}
    />
  );
}

/** Floating window controls (Windows/Linux) — an overlay above whatever the
 * route renders, so it is mounted last in App. */
export function WindowControls() {
  // Stable identity: the desktop bridge exists before the renderer loads, so
  // a one-shot read is enough.
  const win = useMemo(() => desktopWindow(), []);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!win?.hasCaptionControls) return;
    void win
      .isMaximized()
      .then(setMaximized)
      .catch(() => {});
    return win.onMaximizedChange(setMaximized);
  }, [win]);

  if (!win?.hasCaptionControls) return null;

  return (
    <div
      className="fixed top-0 right-0 z-[60] flex print:hidden"
      style={noDragStyle}
    >
      <ControlButton label="Minimize" onClick={() => win.minimize()}>
        <CaptionGlyph>
          <path d="M3 8.5h10" />
        </CaptionGlyph>
      </ControlButton>
      <ControlButton
        label={maximized ? "Restore" : "Maximize"}
        onClick={() => win.toggleMaximize()}
      >
        {maximized ? (
          <CaptionGlyph>
            <path d="M5.5 2.5h8v8" />
            <rect x="2.5" y="5.5" width="8" height="8" />
          </CaptionGlyph>
        ) : (
          <CaptionGlyph>
            <rect x="3.5" y="3.5" width="9" height="9" />
          </CaptionGlyph>
        )}
      </ControlButton>
      <ControlButton label="Close" destructive onClick={() => win.close()}>
        <CaptionGlyph>
          <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
        </CaptionGlyph>
      </ControlButton>
    </div>
  );
}
