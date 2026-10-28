import * as React from "react";
import { cn } from "@/ui/lib/cn";
import { MinusIcon } from "lucide-react";

type OtpContext = { value: string; active: number | null };
const Context = React.createContext<OtpContext>({ value: "", active: null });
type Props = Omit<
  React.ComponentProps<"input">,
  "onChange" | "value" | "children"
> & {
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
  containerClassName?: string;
};
function InputOTP({
  value,
  onChange,
  children,
  className,
  containerClassName,
  maxLength = 6,
  ...props
}: Props) {
  const [active, setActive] = React.useState<number | null>(null);
  const updateSelection = (input: HTMLInputElement) =>
    setActive(Math.min(input.selectionStart ?? value.length, maxLength - 1));
  return (
    <Context.Provider value={{ value, active }}>
      <div
        className={cn(
          "relative flex w-full min-w-0 items-center has-disabled:opacity-50",
          containerClassName,
        )}
      >
        <div aria-hidden="true" className="w-full min-w-0">
          {children}
        </div>
        <input
          {...props}
          data-slot="input-otp"
          type="text"
          value={value}
          maxLength={maxLength}
          spellCheck={false}
          className={cn(
            "absolute inset-0 h-full w-full cursor-text opacity-0",
            className,
          )}
          onChange={(event) => {
            onChange(
              event.currentTarget.value.replace(/\D/g, "").slice(0, maxLength),
            );
            updateSelection(event.currentTarget);
          }}
          onPaste={(event) => {
            event.preventDefault();
            const next = event.clipboardData
              .getData("text")
              .replace(/\D/g, "")
              .slice(0, maxLength);
            onChange(next);
            setActive(Math.min(next.length, maxLength - 1));
          }}
          onFocus={(event) => updateSelection(event.currentTarget)}
          onSelect={(event) => updateSelection(event.currentTarget)}
          onBlur={() => setActive(null)}
        />
      </div>
    </Context.Provider>
  );
}
function InputOTPGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="input-otp-group"
      className={cn("grid w-full auto-cols-fr grid-flow-col gap-2", className)}
      {...props}
    />
  );
}
function InputOTPSlot({
  index,
  className,
  ...props
}: React.ComponentProps<"div"> & { index: number }) {
  const { value, active } = React.useContext(Context);
  return (
    <div
      data-slot="input-otp-slot"
      data-active={active === index}
      className={cn(
        "relative flex aspect-square w-full max-w-(--control-h-lg) items-center justify-center rounded-(--radius-control) border border-input bg-card font-heading text-lg font-medium tabular-nums data-[active=true]:z-10 data-[active=true]:border-ring data-[active=true]:ring-2 data-[active=true]:ring-ring/20 data-[invalid=true]:border-destructive",
        className,
      )}
      {...props}
    >
      {value[index]}
    </div>
  );
}
function InputOTPSeparator(props: React.ComponentProps<"div">) {
  return (
    <div data-slot="input-otp-separator" role="separator" {...props}>
      <MinusIcon />
    </div>
  );
}
export { InputOTP, InputOTPGroup, InputOTPSlot, InputOTPSeparator };
