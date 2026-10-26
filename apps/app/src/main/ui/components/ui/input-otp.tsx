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
          "relative flex items-center has-disabled:opacity-50",
          containerClassName,
        )}
      >
        <div aria-hidden="true">{children}</div>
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
      className={cn("flex items-center", className)}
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
        "relative flex size-(--control-h) items-center justify-center border-y border-r border-input bg-input/30 text-base first:rounded-l-(--radius-control) first:border-l last:rounded-r-(--radius-control) data-[active=true]:z-10 data-[active=true]:border-ring data-[active=true]:ring-[3px] data-[active=true]:ring-ring/50 data-[invalid=true]:border-destructive",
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
