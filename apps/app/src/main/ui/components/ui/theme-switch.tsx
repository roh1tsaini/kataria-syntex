import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/ui/hooks/use-theme";
import { Button } from "@/ui/components/ui/button";

/* design.md Section 3 "Theme switch" - the toggle: both glyphs stay mounted in one
   grid cell and cross-rotate through the swap (Section 5.2). html.dark drives
   the state, so the motion is pure CSS. */
export function ThemeSwitch() {
  const { theme, toggleTheme } = useTheme();
  const label = theme === "dark" ? "Light theme" : "Dark theme";
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggleTheme}
      title={label}
      aria-label={label}
    >
      <span className="grid place-items-center">
        <Sun
          className="col-start-1 row-start-1 size-4 rotate-0 opacity-100 transition-[opacity,transform] duration-200 ease-in-out dark:rotate-90 dark:opacity-0"
          aria-hidden
        />
        <Moon
          className="col-start-1 row-start-1 size-4 -rotate-90 opacity-0 transition-[opacity,transform] duration-200 ease-in-out dark:rotate-0 dark:opacity-100"
          aria-hidden
        />
      </span>
    </Button>
  );
}
