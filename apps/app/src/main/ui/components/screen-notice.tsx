import type { ReactNode } from "react";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/ui/lib/cn";

const TONE_ICON = {
  info: Info,
  warning: TriangleAlert,
  error: CircleAlert,
} as const;

export function ScreenNotice({
  children,
  action,
  tone = "info",
}: {
  children: ReactNode;
  action?: ReactNode;
  tone?: keyof typeof TONE_ICON;
}) {
  const Icon = TONE_ICON[tone];
  return (
    <div
      role={tone === "error" ? "alert" : tone === "warning" ? "status" : "note"}
      data-tone={tone}
      className={cn("screen-notice", tone === "error" && "screen-notice-error")}
    >
      <Icon className="size-(--icon-size) shrink-0" aria-hidden />
      {/* Under 10em the button goes below, not the words into a thin column. */}
      <div className="min-w-0 flex-[1_1_10em]">{children}</div>
      {action}
    </div>
  );
}
