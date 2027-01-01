import { useLayoutEffect, useRef, useState } from "react";
import { Calculator, ChevronLeft, X } from "lucide-react";
import { SidebarIcon } from "@/ui/components/icon-button";
import { useShellBack } from "@/ui/components/shell-back";
import { noDragStyle } from "@/ui/components/title-bar";
import { getMotionTiming } from "@/ui/lib/motion";

/** The corner glyph that just left, held on screen for one cross-fade. */
type LeavingGlyph = {
  /** Which glyph left: the navigation pair or the calculator pair. */
  glyph: "menu" | "back" | "calculator" | "close";
  /** The edge the corner sits on, so one layer serves both circles. */
  edge: "start" | "end";
  /** Bumped per swap, so two swaps in a row restart the animation. */
  id: number;
};

/**
 * The decorative copy of the glyph that just left a phone corner circle, so the
 * outgoing and incoming glyphs cross-fade over one another instead of the
 * circle standing empty for the length of the entry animation. It paints in the
 * same fixed spot as the real circle and takes no pointer, name or focus: the
 * incoming button owns all three from its first frame.
 */
function LeavingGlyphLayer({ leaving }: { leaving: LeavingGlyph | null }) {
  if (!leaving) return null;
  return (
    <span
      key={leaving.id}
      className="mobile-glyph-cross"
      data-edge={leaving.edge}
      aria-hidden="true"
      style={noDragStyle}
    >
      {leaving.glyph === "menu" ? (
        <SidebarIcon />
      ) : leaving.glyph === "back" ? (
        <ChevronLeft className="-translate-x-px" aria-hidden />
      ) : leaving.glyph === "calculator" ? (
        <Calculator aria-hidden />
      ) : (
        <X aria-hidden />
      )}
    </span>
  );
}

/** Frames of slack past the leave animation, so the glyph never blinks back
 * for a render before its own CSS animation has finished. */
const LEAVING_GLYPH_SLACK_MS = 60;

const CORNER_GLYPH = {
  start: ":is(.mobile-nav-trigger, .mobile-back-circle) svg",
  end: ".mobile-calculator-trigger svg",
};

/**
 * Cross-fades a phone corner circle's glyph when its job changes. Only one real
 * button is ever mounted; the glyph that left stays painted for the same beat,
 * so the circle is never empty. A first mount, a crossing of 768px (`glyph` is
 * null) and reduced motion all cut straight to the new glyph.
 */
export function GlyphSwap({
  glyph,
  edge,
  travel = 0,
}: {
  glyph: LeavingGlyph["glyph"] | null;
  edge: LeavingGlyph["edge"];
  /** Sideways pixels the new glyph arrives from. */
  travel?: number;
}) {
  const shown = useRef<LeavingGlyph["glyph"] | null>(null);
  const sequence = useRef(0);
  const [leaving, setLeaving] = useState<LeavingGlyph | null>(null);
  useLayoutEffect(() => {
    const previous = shown.current;
    shown.current = glyph;
    if (previous === null || glyph === null || previous === glyph) return;
    const timing = getMotionTiming("enter");
    const incoming = document.querySelector(CORNER_GLYPH[edge]);
    if (!incoming || timing.duration === 0) return;
    sequence.current += 1;
    setLeaving({ glyph: previous, edge, id: sequence.current });
    const motion = incoming.animate(
      [
        { opacity: 0, transform: `translate3d(${travel}px, 0, 0) scale(0.76)` },
        { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
      ],
      timing,
    );
    const timer = window.setTimeout(
      () => setLeaving(null),
      timing.duration + LEAVING_GLYPH_SLACK_MS,
    );
    return () => {
      window.clearTimeout(timer);
      motion.cancel();
    };
  }, [glyph, edge, travel]);
  return <LeavingGlyphLayer leaving={leaving} />;
}

/** The navigation and Back pair in the top-left corner. It reads the Back
 *  action here so a work page never re-renders the shell for it. */
export function StartGlyphSwap({
  phone,
  forceMenu,
}: {
  phone: boolean;
  forceMenu: boolean;
}) {
  const back = useShellBack() !== null && !forceMenu;
  return (
    <GlyphSwap
      glyph={phone ? (back ? "back" : "menu") : null}
      edge="start"
      travel={back ? 4 : -4}
    />
  );
}
