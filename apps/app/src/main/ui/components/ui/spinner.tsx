import { cn } from "@/ui/lib/cn";
import { Loader2Icon } from "lucide-react";
import "./primitives.css";

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <Loader2Icon
      data-slot="spinner"
      role="status"
      aria-label="Loading"
      className={cn("size-(--icon-size) animate-spin", className)}
      {...props}
    />
  );
}

export { Spinner };
