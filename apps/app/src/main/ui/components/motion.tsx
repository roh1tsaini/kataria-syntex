import { cn } from "@/ui/lib/cn";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "ui-skeleton animate-pulse rounded-(--radius-inner) bg-muted",
        className,
      )}
      aria-hidden
    />
  );
}
