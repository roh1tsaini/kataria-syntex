import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { WorkLayerContext } from "@/ui/lib/work-layer-context";
import { useWorkLayerMemory } from "@/ui/lib/work-layers";

type Layer = { key: string; content: ReactNode };

/**
 * A register and the tasks open over it. A layer that opens as a window leaves
 * what lies behind it in view; a layer that takes the whole page hides it. The
 * layers say which they are (`useWorkPresentation`), so no page repeats the
 * rule.
 */
export function WorkLayerStack({
  children,
  layers,
  suppressFocus,
}: {
  /** The register. It stays mounted under every layer. */
  children: ReactNode;
  layers: readonly Layer[];
  suppressFocus?: () => boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<ReadonlySet<string>>(new Set());
  const cover = useCallback((key: string) => {
    setPages((current) => new Set(current).add(key));
    return () =>
      setPages((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
  }, []);
  // The topmost layer that covers the page; everything under it is hidden.
  const covering = layers.findLastIndex((layer) => pages.has(layer.key));
  useWorkLayerMemory(rootRef, covering + 1, suppressFocus);

  // A window hands focus back to what opened it once the last one closes.
  const opener = useRef<HTMLElement | null>(null);
  const depth = layers.length;
  const last = useRef(0);
  /** The three dots last used here: their menu is gone before a page opens. */
  const menu = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (depth === 0 || last.current > 0) return;
    const active = document.activeElement;
    opener.current =
      active instanceof HTMLElement && rootRef.current?.contains(active)
        ? active
        : menu.current;
  }, [depth]);
  useEffect(() => {
    const before = last.current;
    last.current = depth;
    if (depth > 0 || before === 0) return;
    const target = opener.current;
    opener.current = null;
    if (suppressFocus?.()) return;
    const back =
      target?.isConnected && rootRef.current?.contains(target)
        ? target
        : rootRef.current?.querySelector<HTMLElement>(".page-title");
    back?.focus({ preventScroll: true });
  }, [depth, suppressFocus]);

  return (
    <>
      <div
        ref={rootRef}
        onFocusCapture={(event) => {
          // An open menu stands outside the page, but React tells of it here.
          if (!event.currentTarget.contains(event.target)) return;
          menu.current = event.target.matches(".dots-button")
            ? event.target
            : null;
        }}
        hidden={covering >= 0}
        inert={depth > 0}
        aria-hidden={depth > 0 ? "true" : undefined}
        className="work-page-host"
      >
        {children}
      </div>
      {layers.map((layer, index) => (
        <div
          key={layer.key}
          data-work-layer={index}
          hidden={index < covering}
          inert={index < depth - 1}
          className="work-page-host"
        >
          <LayerPlace
            layerKey={layer.key}
            top={index === depth - 1}
            overWindow={index > 0 && !pages.has(layers[index - 1]?.key ?? "")}
            cover={cover}
          >
            {layer.content}
          </LayerPlace>
        </div>
      ))}
    </>
  );
}

function LayerPlace({
  layerKey,
  top,
  overWindow,
  cover,
  children,
}: {
  layerKey: string;
  top: boolean;
  overWindow: boolean;
  cover: (key: string) => () => void;
  children: ReactNode;
}) {
  const place = useMemo(
    () => ({ top, overWindow, coverPage: () => cover(layerKey) }),
    [top, overWindow, cover, layerKey],
  );
  return <WorkLayerContext value={place}>{children}</WorkLayerContext>;
}
