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
      {/* The button goes below before the words become a thin column. */}
      <div className="screen-notice-text">
        <Icon aria-hidden />
        <div>{children}</div>
      </div>
      {action}
    </div>
  );
}
