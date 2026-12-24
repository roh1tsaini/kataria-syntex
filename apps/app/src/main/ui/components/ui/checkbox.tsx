import * as React from "react";
import { cn } from "@/ui/lib/cn";
import "./primitives.css";

type ChoiceInputProps = Omit<React.ComponentProps<"input">, "type">;

/* A native input stays on top of the drawn box, so labels, forms, keyboard
   and screen readers behave exactly like a browser checkbox or radio. */
function ChoiceTick({
  type,
  slot,
  className,
  ...props
}: ChoiceInputProps & { type: "checkbox" | "radio"; slot: string }) {
  return (
    <span data-slot={slot} className={cn("ui-check", className)}>
      <input type={type} className="ui-check-input" {...props} />
      <span className="ui-check-box" aria-hidden="true">
        <svg className="ui-check-mark" viewBox="0 0 16 16" fill="none">
          <path d="M3.5 8.4 6.6 11.4 12.5 4.8" pathLength="1" />
        </svg>
      </span>
    </span>
  );
}

function Checkbox({ className, ...props }: ChoiceInputProps) {
  return (
    <ChoiceTick
      type="checkbox"
      slot="checkbox"
      className={className}
      {...props}
    />
  );
}

/* A single choice shares the checkbox's drawn box and tick mark, so a
   tick-wise option reads like the app's checklist rows. */
function Radio({ className, ...props }: ChoiceInputProps) {
  return (
    <ChoiceTick type="radio" slot="radio" className={className} {...props} />
  );
}

export { Checkbox, Radio };
