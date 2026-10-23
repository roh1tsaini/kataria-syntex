import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import { useTheme, type ThemePreference } from "@/ui/hooks/use-theme";
import { cn } from "@/ui/lib/cn";

/**
 * The one theme option list (design.md "Option lists"): System, Light, Dark.
 * The icon variant keeps the compact control in the shell footer and on the
 * download page.
 */

const THEME_OPTIONS: {
  value: ThemePreference;
  label: string;
  icon: LucideIcon;
}[] = [
  { value: "system", label: "System", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

const THEME_ITEMS = THEME_OPTIONS.map(({ value, label }) => ({ value, label }));

export function ThemeSelect({
  variant = "default",
  className,
}: {
  variant?: "default" | "icon";
  className?: string;
}) {
  const { preference, setTheme } = useTheme();
  const active =
    THEME_OPTIONS.find((option) => option.value === preference) ??
    THEME_OPTIONS[0];
  const ActiveIcon = active.icon;

  return (
    <Select
      items={THEME_ITEMS}
      value={preference}
      onValueChange={(next) => {
        if (next) setTheme(next);
      }}
    >
      <SelectTrigger
        aria-label={`Theme: ${active.label}`}
        title={`Theme: ${active.label}`}
        className={cn(
          variant === "icon" &&
            "size-11 justify-center rounded-full p-0 [&>svg:last-of-type]:hidden",
          className,
        )}
      >
        <ActiveIcon
          className={cn("size-4", variant === "icon" && "size-5")}
          aria-hidden
        />
        {variant === "default" && <SelectValue />}
      </SelectTrigger>
      <SelectContent align="end">
        {THEME_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <option.icon className="size-4" aria-hidden />
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
