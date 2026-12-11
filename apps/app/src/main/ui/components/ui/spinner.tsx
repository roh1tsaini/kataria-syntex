import { cn } from "@/ui/lib/cn";
import { LoaderCircle } from "lucide-react";
import "./primitives.css";

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <LoaderCircle
      data-slot="spinner"
      role="status"
      aria-label="Loading…"
      className={cn("size-(--icon-size) animate-spin", className)}
      {...props}
    />
  );
}

export { Spinner };
