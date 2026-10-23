import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useReducedMotion } from "motion/react";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { IconButton } from "@/ui/components/icon-button";
import { cn } from "@/ui/lib/cn";

export interface TabBarItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

interface TabBarProps {
  items: TabBarItem[];
  pathname: string;
  onMore: () => void;
  /** Hidden while a full-screen surface (nav drawer) covers it. */
  hidden?: boolean;
}

const isEditable = (el: Element | null): boolean =>
  el instanceof HTMLElement &&
  (el.matches("input, textarea, select") || el.isContentEditable);

export function TabBar({ items, pathname, onMore, hidden }: TabBarProps) {
  const reduceMotion = useReducedMotion();
  const [editing, setEditing] = useState(false);
  // Icon pop answers selection (design.md Section 4.2, floating phone
  // navigation) — null means "never yet", so the initial mount never pulses.
  const [popKey, setPopKey] = useState<number | null>(null);
  const active = items.findIndex((item) =>
    item.end
      ? pathname === item.to
      : pathname === item.to || pathname.startsWith(`${item.to}/`),
  );

  const activeKey = items[active]?.to ?? null;
  const [previousActive, setPreviousActive] = useState<string | null>(
    activeKey,
  );
  if (previousActive !== activeKey) {
    setPreviousActive(activeKey);
    setPopKey((key) => (key ?? 0) + 1);
  }

  useEffect(() => {
    const update = () => setEditing(isEditable(document.activeElement));
    // The next target keeps the bar hidden when focus moves between fields.
    const onFocusOut = (event: FocusEvent) => {
      setEditing(
        isEditable(
          event.relatedTarget instanceof Element ? event.relatedTarget : null,
        ),
      );
    };
    update();
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  const itemClass = "relative shrink-0";
  const popClass =
    reduceMotion || popKey === null
      ? undefined
      : "animate-[tab-pop_260ms_var(--ease-morph)]";

  return (
    <nav
      aria-label="Quick navigation"
      className={cn(
        "pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center pb-[calc(12px+var(--safe-area-inset-bottom))] md:hidden",
        (editing || hidden) && "invisible",
      )}
    >
      <div className="pointer-events-auto flex items-center gap-1 rounded-4xl bg-card p-1.5 shadow-lg ring-1 ring-foreground/5">
        {items.map((item, index) => (
          <IconButton
            key={item.to}
            render={
              <Link
                to={item.to}
                aria-label={item.label}
                title={item.label}
                aria-current={active === index ? "page" : undefined}
              />
            }
            nativeButton={false}
            className={cn(
              itemClass,
              active === index
                ? "text-foreground"
                : "text-muted-foreground [@media(hover:hover)]:hover:text-foreground",
            )}
          >
            <item.icon
              key={active === index ? `pop-${popKey}` : "idle"}
              className={cn("relative", active === index && popClass)}
              aria-hidden
            />
            {active === index && (
              <span
                aria-hidden
                className="absolute bottom-2 left-1/2 size-1 -translate-x-1/2 rounded-full bg-foreground"
              />
            )}
          </IconButton>
        ))}
        <IconButton
          onClick={onMore}
          aria-label="More navigation"
          aria-haspopup="dialog"
          title="More navigation"
          className={cn(
            itemClass,
            "text-muted-foreground [@media(hover:hover)]:hover:text-foreground",
          )}
        >
          <Ellipsis className="relative" aria-hidden />
        </IconButton>
      </div>
    </nav>
  );
}
