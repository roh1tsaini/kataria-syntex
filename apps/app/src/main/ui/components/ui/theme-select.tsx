import { Suspense, useState } from "react";
import { ChevronDown, Monitor, Moon, Sun, type LucideIcon } from "lucide-react";

import { lazyRoute } from "@/lib/lazy-route";
import { useTheme, type ThemePreference } from "@/ui/hooks/use-theme";
import { useTooltip } from "@/ui/components/ui/tooltip";
import { cn } from "@/ui/lib/cn";
import { LazyLoadBoundary } from "./lazy-boundary";

// The appearance menu (the select overlay family) mounts only when the
// trigger first opens, so guest pages never parse it to paint their sign-in
// or download screens. The plain button below wears the trigger's exact
// classes until the chunk lands, warmed on hover/focus.
const loadThemeSelectMenu = () =>
  import("@/ui/components/ui/theme-select-menu").then((m) => ({
    default: m.ThemeSelectMenu,
  }));
// A dedicated warmup instance: prefetching must not consume the render
// instance's one-shot lazy, which the retry below replaces with a fresh one.
const themeSelectMenuWarmup = lazyRoute(loadThemeSelectMenu);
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

// The trigger's own classes (`SELECT_TRIGGER_CLASS` in ui/select.tsx plus
// the size variant), copied so the fallback button needs no select import.
const TRIGGER_CLASS =
  "ui-select-trigger flex items-center justify-between gap-2 rounded-(--radius-control) border border-input bg-clip-padding bg-card px-(--control-px) py-1 text-(length:--text-body) text-foreground outline-none select-none hover:border-(--input-hover) hover:bg-(--surface-hover) disabled:pointer-events-none disabled:bg-muted disabled:opacity-45 aria-invalid:border-destructive data-placeholder:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0";

export function ThemeSelect({
  variant = "default",
  className,
}: {
  variant?: "default" | "icon";
  className?: string;
}) {
  const { preference } = useTheme();
  const [wantMenu, setWantMenu] = useState(false);
  // A failed chunk drops back to the plain trigger and retries on the next
  // press, under a fresh lazyRoute component (a rejected lazy never re-imports).
  const [ThemeSelectMenu, setThemeSelectMenu] = useState(() =>
    lazyRoute(loadThemeSelectMenu),
  );
  const active =
    THEME_OPTIONS.find((option) => option.value === preference) ??
    THEME_OPTIONS[0];
  const ActiveIcon = active.icon;
  const triggerTooltip = useTooltip(`Appearance: ${active.label}`);
  const fallback = (
    <button
      type="button"
      data-slot="select-trigger"
      data-size={variant}
      data-layout="content"
      {...triggerTooltip}
      aria-label={`Appearance: ${active.label}`}
      // The loaded trigger owns the combobox contract; until its chunk
      // lands the fallback at least announces the list it opens.
      aria-haspopup="listbox"
      aria-expanded={false}
      className={cn(
        TRIGGER_CLASS,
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
      onClick={() => setWantMenu(true)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        setWantMenu(true);
      }}
    >
      <ActiveIcon aria-hidden />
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
  );
  if (!wantMenu) return fallback;
  return (
    <LazyLoadBoundary
      fallback={fallback}
      onError={() => {
        setWantMenu(false);
        setThemeSelectMenu(() => lazyRoute(loadThemeSelectMenu));
      }}
    >
      <Suspense fallback={fallback}>
        <ThemeSelectMenu variant={variant} className={className} defaultOpen />
      </Suspense>
    </LazyLoadBoundary>
  );
}
