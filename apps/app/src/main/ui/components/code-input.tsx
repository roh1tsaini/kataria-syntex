import type { ComponentProps } from "react";
import { Input } from "./ui/input";
import { cn } from "@/ui/lib/cn";

/**
 * One-time code field (sign-in, Telegram and authenticator codes): numeric
 * keypad, code-font digits that keep their width, and the browser's one-time
 * code autofill. Callers keep their own id, length and validation.
 */
export function CodeInput({ className, ...props }: ComponentProps<"input">) {
  return (
    <Input
      inputMode="numeric"
      autoComplete="one-time-code"
      spellCheck={false}
      {...props}
      className={cn(
        "text-center font-mono text-(length:--text-section) tracking-(--tracking-code) tabular-nums slashed-zero",
        className,
      )}
    />
  );
}
