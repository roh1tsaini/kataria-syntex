import type { ComponentProps } from "react";
import { cn } from "@/ui/lib/cn";

type PageLayoutProps = ComponentProps<"div"> & {
  width?: "download" | "form" | "compact" | "standard" | "wide";
};

export function PageLayout({
  width = "standard",
  className,
  ...props
}: PageLayoutProps) {
  return (
    <div
      {...props}
      data-width={width}
      className={cn("page-layout page-stack", className)}
    />
  );
}
