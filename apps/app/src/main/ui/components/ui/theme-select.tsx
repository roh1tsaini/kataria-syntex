import { Suspense, useEffect, useRef, useState } from "react";
import { ChevronDown, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";

import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { useTheme, type ThemePreference } from "@/ui/hooks/use-theme";
import { Spinner } from "@/ui/components/ui/spinner";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { cn } from "@/ui/lib/cn";
import { SELECT_TRIGGER_CLASS } from "@/ui/lib/select-trigger-class";
import { LazyLoadBoundary } from "./lazy-boundary";

// The appearance menu (the select overlay family) mounts only when the
// trigger first opens, so guest pages never parse it to paint their sign-in
// or download screens. The trigger stays mounted across load and open so it
// never remounts or loses focus.
let themeSelectMenuLoaded = false;
const loadThemeSelectMenu = () =>
  import("@/ui/components/ui/theme-select-menu").then((m) => {
    themeSelectMenuLoaded = true;
    return { default: m.ThemeSelectMenu };
  });
// A dedicated warmup instance: prefetching must not consume the render
// instance's one-shot lazy, which the retry below replaces with a fresh one.
const themeSelectMenuWarmup = lazyRoute(loadThemeSelectMenu);
warmLater(themeSelectMenuWarmup.preload);
const prefetchThemeSelectMenu = () => {
  void themeSelectMenuWarmup.preload().catch(() => {});
};

export const THEME_OPTIONS: {
  value: ThemePreference;
  label: string;
  icon: LucideIcon;
}[] = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

export function ThemeSelect({
  variant = "default",
  className,
}: {
  variant?: "default" | "icon";
  className?: string;
}) {
  const { preference } = useTheme();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [pending, setPending] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // A failed chunk drops back to the closed trigger and retries on the next
  // press, under a fresh lazyRoute component (a rejected lazy never re-imports).
  const [ThemeSelectMenu, setThemeSelectMenu] = useState(() =>
    lazyRoute(loadThemeSelectMenu),
  );
  const active =
    THEME_OPTIONS.find((option) => option.value === preference) ??
    THEME_OPTIONS[0];
  const ActiveIcon = active.icon;
  const triggerTooltip = useTooltip(`Appearance: ${active.label}`);

  const openMenu = () => {
    if (themeSelectMenuLoaded) {
      setMounted(true);
      setOpen(true);
      return;
    }
    if (pending) return;
    setPending(true);
    void themeSelectMenuWarmup
      .preload()
      .then(() => {
        if (!mountedRef.current) return;
        setMounted(true);
        setOpen(true);
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setThemeSelectMenu(() => lazyRoute(loadThemeSelectMenu));
      })
      .finally(() => {
        if (mountedRef.current) setPending(false);
      });
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-slot="select-trigger"
        data-size={variant}
        data-layout="content"
        data-popup-open={open ? "" : undefined}
        {...triggerTooltip}
        aria-label={`Appearance: ${active.label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-busy={pending || undefined}
        disabled={pending}
        className={cn(
          SELECT_TRIGGER_CLASS,
          variant === "icon"
            ? "size-(--control-h) justify-center rounded-(--radius-full) p-0 [&_svg:not([class*='size-'])]:size-(--icon-size) [&>svg:last-of-type]:hidden"
            : "[&_svg:not([class*='size-'])]:size-(--icon-size)",
          variant === "icon" && "rounded-(--radius-full) bg-card",
          className,
        )}
        onPointerEnter={(event) => {
          prefetchThemeSelectMenu();
          triggerTooltip.onPointerEnter(event);
        }}
        onFocus={(event) => {
          prefetchThemeSelectMenu();
          triggerTooltip.onFocus(event);
        }}
        onClick={() => {
          if (open) setOpen(false);
          else openMenu();
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          openMenu();
        }}
      >
        {pending ? <Spinner aria-hidden /> : <ActiveIcon aria-hidden />}
        {variant === "default" && (
          <span className="ui-select-value flex flex-1 text-left">
            {active.label}
          </span>
        )}
        <ChevronDown
          className="ui-trigger-chevron text-muted-foreground size-(--icon-size)"
          aria-hidden
        />
      </button>
      {mounted && (
        <LazyLoadBoundary
          fallback={null}
          onError={() => {
            setMounted(false);
            setOpen(false);
            setThemeSelectMenu(() => lazyRoute(loadThemeSelectMenu));
          }}
        >
          <Suspense fallback={null}>
            <ThemeSelectMenu
              open={open}
              onOpenChange={setOpen}
              anchorRef={triggerRef}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
    </>
  );
}
