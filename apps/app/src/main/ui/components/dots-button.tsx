import { forwardRef, type ComponentProps } from "react";
import { Ellipsis } from "lucide-react";
import { cn } from "@/ui/lib/cn";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

/**
 * The app's one three-dot button. A phone draws it as a circle, a clear thing
 * to tap. On a PC it is a square like every other control: `row` shows only the
 * dots until the pointer or the keyboard is on it, and `bar`, which stands
 * beside real buttons, keeps their outline.
 */
export const DotsButton = forwardRef<
  HTMLButtonElement,
  Omit<ComponentProps<typeof Button>, "children" | "size" | "shape"> & {
    place: "row" | "bar";
    busy?: boolean;
  }
>(function DotsButton(
  { place, busy = false, className, variant = "outline", ...props },
  ref,
) {
  return (
    <Button
      {...props}
      ref={ref}
      type="button"
      variant={variant}
      size="icon"
      shape="circle"
      data-place={place}
      className={cn("dots-button", className)}
    >
      {busy ? <Spinner aria-hidden /> : <Ellipsis aria-hidden />}
    </Button>
  );
});
