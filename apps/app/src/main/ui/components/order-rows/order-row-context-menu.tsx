import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RegisterAction } from "@/ui/components/register-card";

/**
 * Lightweight right-click context menu for PC rows, reusing the exact action
 * list from the three-dot menu and keeping keyboard Escape/arrow navigation.
 */
export function OrderRowContextMenu({
  x,
  y,
  label,
  actions,
  onClose,
}: {
  x: number;
  y: number;
  label: string;
  actions: readonly RegisterAction[];
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const node = menuRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const pad = 12;
    const left = Math.min(
      Math.max(pad, x),
      Math.max(pad, window.innerWidth - rect.width - pad),
    );
    const top = Math.min(
      Math.max(pad, y),
      Math.max(pad, window.innerHeight - rect.height - pad),
    );
    setPos({ left, top });
  }, [x, y]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        menuRef.current.contains(event.target)
      ) {
        return;
      }
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const node = menuRef.current;
      if (!node) return;
      const items = [
        ...node.querySelectorAll<HTMLButtonElement>(
          'button[role="menuitem"]:not(:disabled)',
        ),
      ];
      if (!items.length) return;
      event.preventDefault();
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === "ArrowDown"
          ? items[(idx + 1) % items.length]
          : items[(idx - 1 + items.length) % items.length];
      next?.focus();
    };
    const onScroll = () => onClose();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    const first = menuRef.current?.querySelector<HTMLButtonElement>(
      'button[role="menuitem"]:not(:disabled)',
    );
    first?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [onClose]);

  const dividerBefore = (index: number) =>
    index > 0 &&
    Boolean(actions[index]?.destructive) &&
    !actions[index - 1]?.destructive;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      tabIndex={-1}
      aria-label={label}
      className="order-row-context-menu"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {actions.map((action, index) => {
        const Icon = action.icon;
        return (
          <Fragment key={action.label}>
            {dividerBefore(index) && (
              <div role="separator" className="order-row-context-divider" />
            )}
            <button
              type="button"
              role="menuitem"
              disabled={action.disabled}
              data-destructive={action.destructive || undefined}
              className="order-row-context-item"
              aria-label={action.name}
              onClick={() => {
                if (action.disabled) return;
                onClose();
                action.onSelect?.();
              }}
            >
              {Icon && <Icon aria-hidden className="size-4 shrink-0" />}
              <span>{action.label}</span>
            </button>
          </Fragment>
        );
      })}
    </div>,
    document.body,
  );
}
