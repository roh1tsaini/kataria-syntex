import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { SPRING } from "@/ui/lib/motion";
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
  const id = useId();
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

  const selection = (
    <motion.span
      aria-hidden
      layoutId={reduceMotion ? undefined : "selection"}
      initial={false}
      transition={reduceMotion ? { duration: 0 } : SPRING}
      className="absolute inset-0 rounded-4xl bg-primary"
    />
  );
  const itemClass = "relative size-11 shrink-0 rounded-4xl p-0 touch-44";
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
      <LayoutGroup id={id}>
        <div className="pointer-events-auto flex items-center gap-1 rounded-4xl bg-card p-1.5 shadow-lg ring-1 ring-foreground/5">
          {items.map((item, index) => (
            <Button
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
              variant="ghost"
              size="icon"
              className={cn(
                itemClass,
                active === index
                  ? "text-primary-foreground [@media(hover:hover)]:hover:text-primary-foreground"
                  : "text-muted-foreground [@media(hover:hover)]:hover:text-foreground",
              )}
            >
              {active === index && selection}
              <item.icon
                key={active === index ? `pop-${popKey}` : "idle"}
                className={cn("relative size-5", active === index && popClass)}
                aria-hidden
              />
            </Button>
          ))}
          <Button
            variant="ghost"
            size="icon"
            onClick={onMore}
            aria-label="More navigation"
            aria-haspopup="dialog"
            title="More navigation"
            className={cn(
              itemClass,
              "text-muted-foreground [@media(hover:hover)]:hover:text-foreground",
            )}
          >
            <Ellipsis className="relative size-5" aria-hidden />
          </Button>
        </div>
      </LayoutGroup>
    </nav>
  );
}
