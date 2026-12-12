import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { Button } from "@/ui/components/ui/button";
import { useScrollEdgeFade } from "@/ui/lib/scroll-edge-fades";
import "@/ui/globals.css";

if (!import.meta.env.DEV || import.meta.env.MODE !== "demo")
  throw new Error("Test fixtures require the local UI demo.");

/**
 * Scroll edge fades, mounted the way the app mounts them: the component that
 * owns a container hands it to the shared pass through its own ref. Nothing
 * here appends a scroller from outside React, because a container the app did
 * not mount never asks for a fade.
 */

/** The rows a probe scrolls, taller together than any probe box. */
function Rows({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <span
          key={index}
          style={{ display: "block", height: 32, margin: 0, flex: "none" }}
        >
          Row {index + 1}
        </span>
      ))}
    </>
  );
}

/** A probe box: the spec sets its height, rows and axis through props. */
function Probe({
  id,
  axis,
  height,
  rows,
  left,
  column,
}: {
  id: string;
  axis: "x" | "y";
  height: number;
  rows: number;
  /** Kept clear of the controls, so a click never lands on a probe. */
  left: number;
  column?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollEdgeFade(ref);
  const fade = axis === "x" ? "scroll-edge-fade-x" : "scroll-edge-fade-y";
  return (
    <div
      ref={ref}
      id={id}
      className={fade}
      style={{
        position: "fixed",
        left,
        bottom: 16,
        zIndex: 2147483647,
        display: column ? "flex" : "block",
        flexDirection: column ? "column" : undefined,
        width: 240,
        height,
        overflowX: axis === "x" ? "auto" : "hidden",
        overflowY: axis === "y" ? "auto" : "hidden",
        background: "white",
      }}
    >
      <Rows count={rows} />
    </div>
  );
}

/**
 * A menu-style list inside a portal, which lands outside the React root the
 * app renders and still asks for its own fade.
 */
function PortalProbe() {
  const ref = useRef<HTMLDivElement>(null);
  useScrollEdgeFade(ref);
  return createPortal(
    <div
      ref={ref}
      id="fade-portal"
      className="scroll-edge-fade-y"
      style={{
        position: "fixed",
        left: 320,
        top: 16,
        zIndex: 2147483647,
        width: 240,
        height: 120,
        overflowY: "auto",
        background: "white",
      }}
    >
      <Rows count={20} />
    </div>,
    document.body,
  );
}

function Fixture() {
  // The probe box grows until its rows fit, shrinks until they overflow, and
  // leaves the page so the mount and cleanup sides of the ref both run.
  const [height, setHeight] = useState(120);
  const [mounted, setMounted] = useState(true);
  return (
    <main
      style={{ padding: 24, display: "grid", gap: 12, justifyItems: "start" }}
    >
      <Button type="button" data-testid="grow" onClick={() => setHeight(800)}>
        Grow the probe
      </Button>
      <Button type="button" data-testid="shrink" onClick={() => setHeight(120)}>
        Shrink the probe
      </Button>
      <Button
        type="button"
        data-testid="unmount"
        onClick={() => setMounted(false)}
      >
        Unmount the probe
      </Button>
      <Button
        type="button"
        data-testid="mount"
        onClick={() => setMounted(true)}
      >
        Mount the probe
      </Button>
      {mounted && (
        <Probe
          id="fade-probe"
          axis="y"
          height={height}
          rows={20}
          left={320}
          column
        />
      )}
      <Probe id="fade-row" axis="x" height={48} rows={1} left={600} column />
      <PortalProbe />
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("The fixture page needs a root element.");
createRoot(root).render(<Fixture />);
