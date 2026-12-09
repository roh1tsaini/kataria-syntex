import { useState } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import { useTheme } from "@/ui/hooks/use-theme";
import { cn } from "@/ui/lib/cn";
import { THEME_OPTIONS } from "./theme-select";

const THEME_ITEMS = THEME_OPTIONS.map(({ value, label }) => ({ value, label }));

/** The appearance menu. Loaded on first open so the select overlay family
 *  stays off the guest pages' first paint; `theme-select.tsx` renders the
 *  same trigger until this chunk lands. */
export function ThemeSelectMenu({
  variant = "default",
  className,
  defaultOpen = false,
}: {
  variant?: "default" | "icon";
  className?: string;
  defaultOpen?: boolean;
}) {
  const { preference, setTheme } = useTheme();
  const [open, setOpen] = useState(defaultOpen);
  const active =
    THEME_OPTIONS.find((option) => option.value === preference) ??
    THEME_OPTIONS[0];
  const ActiveIcon = active.icon;

  return (
    <Select
      sheetTitle="Appearance mode"
      items={THEME_ITEMS}
      value={preference}
      open={open}
      onOpenChange={setOpen}
      onValueChange={(next) => {
        if (next) setTheme(next);
      }}
    >
      <SelectTrigger
        size={variant === "icon" ? "icon" : "default"}
        title={`Appearance: ${active.label}`}
        aria-label={`Appearance: ${active.label}`}
        className={cn(
          variant === "icon" && "rounded-(--radius-full) bg-card",
          className,
        )}
      >
        <ActiveIcon aria-hidden />
        {variant === "default" && <SelectValue />}
      </SelectTrigger>
      <SelectContent align="end">
        {THEME_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <option.icon aria-hidden />
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
