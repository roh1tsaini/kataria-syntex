import * as React from "react";
import { cn } from "@/ui/lib/cn";
import "./primitives.css";

type ChoiceInputProps = Omit<React.ComponentProps<"input">, "type">;

/* A native input stays on top of the drawn box, so labels, forms, keyboard
   and screen readers behave exactly like a browser checkbox or radio. */
function ChoiceInput({
  type,
  className,
  ...props
}: ChoiceInputProps & { type: "checkbox" | "radio" }) {
  return (
    <span data-slot={type} className={cn("ui-check", className)}>
      <input type={type} className="ui-check-input" {...props} />
      <span className="ui-check-box" aria-hidden="true">
        {type === "checkbox" ? (
          <svg className="ui-check-mark" viewBox="0 0 16 16" fill="none">
            <path d="M3.5 8.4 6.6 11.4 12.5 4.8" pathLength="1" />
          </svg>
        ) : (
          <span className="ui-radio-dot" />
        )}
      </span>
    </span>
  );
}

function Checkbox(props: ChoiceInputProps) {
  return <ChoiceInput type="checkbox" {...props} />;
}

function Radio(props: ChoiceInputProps) {
  return <ChoiceInput type="radio" {...props} />;
}

export { Checkbox, Radio };
