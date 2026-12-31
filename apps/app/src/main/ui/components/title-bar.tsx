import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { desktopWindow } from "@/lib/platform";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import { toastError } from "@kataria-syntex/app-core/toast";
import { useTooltip } from "@/ui/components/ui/tooltip";

/** Electron resolves overlapping drag regions in DOM order. Keep the root
 * strip first and nest every interactive control inside a no-drag region;
 * z-index does not determine which region wins. */

export const dragStyle = { WebkitAppRegion: "drag" } as CSSProperties;
export const noDragStyle = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** Caption glyphs share one centered 16px box with rounded 1.25px strokes,
 * so minimize, maximize, restore and close read as one balanced family on
 * every route and stay aligned when maximize swaps to restore. */
function CaptionGlyph({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-(--icon-size)"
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
  // Caption controls fill their hit slot while the inset pill inside carries
  // the hover, press and focus states (globals.css). The label rides the app's
  // own tooltip on hover and keyboard focus, never the browser's native
  // bubble; the aria-label already names the button.
  const tooltip = useTooltip(label);
  return (
    <button
      type="button"
      aria-label={label}
      {...tooltip}
      onClick={() =>
        void onClick().catch((error: unknown) =>
          toastError("Could not change the window", friendlyError(error)),
        )
      }
      className={destructive ? "wc wc-close" : "wc"}
    >
      {children}
    </button>
  );
}

/** The window's drag rect for screens without the app shell (sign-in, update,
 * errors). Chromium resolves app regions in paint order, so this fixed strip
 * would paint over the shell's sidebar row and top bar and swallow their
 * clicks; globals.css removes it while the shell is mounted, and the shell
 * marks its own drag surfaces. Electron-only, and `hidden` from print. */
export function ChromeDragStrip() {
  const win = desktopWindow();
  if (!win) return null;
  return (
    <div
      className="chrome-drag-strip fixed inset-x-0 top-0 z-20 h-(--app-bar-h) print:hidden"
      style={dragStyle}
    />
  );
}

/** Floating window controls (Windows/Linux): an overlay above whatever the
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
      role="group"
      aria-label="Window controls"
      className="fixed top-0 right-0 z-[60] flex print:hidden"
      style={noDragStyle}
    >
      <ControlButton label="Minimize" onClick={() => win.minimize()}>
        <CaptionGlyph>
          <path d="M3.5 8h9" />
        </CaptionGlyph>
      </ControlButton>
      <ControlButton
        label={maximized ? "Restore" : "Maximize"}
        onClick={() => win.toggleMaximize()}
      >
        {maximized ? (
          <CaptionGlyph>
            <path d="M5.5 5.5V5a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 12.5 5v4a1.5 1.5 0 0 1-1.5 1.5h-.5" />
            <rect x="3.5" y="5.5" width="7" height="7" rx="1.4" />
          </CaptionGlyph>
        ) : (
          <CaptionGlyph>
            <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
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
