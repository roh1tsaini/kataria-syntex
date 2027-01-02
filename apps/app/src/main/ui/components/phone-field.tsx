import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
} from "react";
import { ChevronDown } from "lucide-react";
import {
  groupDigits,
  INDIA,
  nationalDigits,
  phoneCountry,
  readPhone,
  type PhoneCountry,
} from "@kataria-syntex/shared/phone";
import { lazyRoute } from "@/lib/lazy-route";
import { warmLater } from "@/lib/warm-code";
import { CountryFlag, loadFlags } from "@/ui/components/country-flag";
import { Skeleton } from "@/ui/components/motion";
import { Input } from "@/ui/components/ui/input";
import { LazyLoadBoundary } from "@/ui/components/ui/lazy-boundary";
import { cn } from "@/ui/lib/cn";
import { countryName } from "@/ui/lib/country-name";
import { SELECT_TRIGGER_CLASS } from "@/ui/lib/select-trigger-class";
import "./phone-field.css";

const loadCountryMenu = () =>
  Promise.all([import("@/ui/components/country-menu"), loadFlags()]).then(
    ([module]) => ({ default: module.CountryMenu }),
  );
const countryMenuWarmup = lazyRoute(loadCountryMenu);
warmLater(countryMenuWarmup.preload);

/** The country button and an empty input, while a form is loading. */
export function PhoneInputSkeleton() {
  return (
    <div className="phone-field">
      <span
        className={cn(SELECT_TRIGGER_CLASS, "phone-field-code")}
        aria-hidden="true"
      >
        <CodeWords country={INDIA} />
      </span>
      <Skeleton shape="control" className="h-(--control-h) flex-1" />
    </div>
  );
}

function CodeWords({ country }: { country: PhoneCountry }) {
  return (
    <>
      <CountryFlag iso={country.iso} />
      <span className="phone-field-prefix">{`+${country.code}`}</span>
      <ChevronDown
        className="ui-trigger-chevron size-(--icon-size) text-muted-foreground"
        aria-hidden
      />
    </>
  );
}

/** The country a field shows. Countries sharing a calling code are told apart
 *  by the first digits, and by the person's own choice until those say more. */
function shownCountry(value: string, picked: PhoneCountry): PhoneCountry {
  const { country, digits } = readPhone(value);
  if (!digits || !value.startsWith("+")) return value ? country : picked;
  if (country.code !== picked.code) return country;
  if (country.area || (picked.area && digits.length > 2)) return country;
  return picked;
}

/** Where the caret stands after a number of digits in a grouped number. */
function caretAfter(text: string, digits: number): number {
  let at = 0;
  for (let seen = 0; at < text.length && seen < digits; at += 1)
    if (/\d/.test(text[at])) seen += 1;
  return at;
}

type PhoneInputProps = Omit<
  ComponentProps<typeof Input>,
  "type" | "inputMode" | "value" | "onChange" | "ref"
> & {
  /** `+` with the country code and digits, or empty. */
  value: string;
  onValueChange: (value: string) => void;
  ref?: ComponentProps<"input">["ref"];
};

/**
 * The app's only phone number input: a country button with its flag and code,
 * India at first, before a number that is spaced as that country writes it.
 */
export function PhoneInput({
  value,
  onValueChange,
  className,
  placeholder,
  autoComplete = "tel-national",
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  disabled,
  ref,
  ...props
}: PhoneInputProps) {
  const hintId = useId();
  const [picked, setPicked] = useState(() => readPhone(value).country);
  const country = shownCountry(value, picked);
  const text = groupDigits(readPhone(value).digits, country);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const attachInput = useCallback(
    (element: HTMLInputElement | null) => {
      inputRef.current = element;
      if (typeof ref === "function") return ref(element);
      if (ref) ref.current = element;
      return undefined;
    },
    [ref],
  );
  const caret = useRef<number | null>(null);
  const [, redraw] = useState(0);
  useLayoutEffect(() => {
    const at = caret.current;
    caret.current = null;
    if (at !== null && document.activeElement === inputRef.current)
      inputRef.current?.setSelectionRange(at, at);
  });

  const write = (digits: string, next: PhoneCountry) =>
    onValueChange(digits ? `+${next.code}${digits}` : "");

  const change = (event: ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    // A number copied from a chat or a contact can carry unseen marks or a
    // bracket before its `+`.
    const plus = raw.replace(/^[^\d+]+/, "");
    const pasted = plus.startsWith("+") ? readPhone(plus) : null;
    const next = pasted?.digits ? pasted.country : country;
    const rawDigits = raw.replace(/\D/g, "");
    let before = raw
      .slice(0, event.target.selectionStart ?? raw.length)
      .replace(/\D/g, "").length;
    let digits = nationalDigits(pasted?.digits ? pasted.digits : raw, next);
    // Rubbing out the space between two groups rubs out the digit before it.
    if (
      before > 0 &&
      raw.length < text.length &&
      rawDigits === text.replace(/\D/g, "") &&
      (event.nativeEvent as InputEvent).inputType === "deleteContentBackward"
    ) {
      digits = digits.slice(0, before - 1) + digits.slice(before);
      before -= 1;
    } else if (before === rawDigits.length) before = digits.length;
    caret.current = caretAfter(groupDigits(digits, next), before);
    setPicked(next);
    write(digits, next);
    redraw((count) => count + 1);
  };

  const invalid = ariaInvalid === true || ariaInvalid === "true";
  return (
    <div
      className={cn("phone-field", className)}
      data-invalid={invalid || undefined}
      data-disabled={disabled || undefined}
    >
      <CountryButton
        country={country}
        disabled={disabled}
        inputRef={inputRef}
        onChoose={(iso) => {
          const next = phoneCountry(iso);
          setPicked(next);
          write(nationalDigits(readPhone(value).digits, next), next);
        }}
      />
      <span id={hintId} className="sr-only">
        Country code +{country.code} is added.
      </span>
      <Input
        {...props}
        ref={attachInput}
        type="tel"
        inputMode="numeric"
        autoComplete={autoComplete}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder={
          placeholder ?? (country === INDIA ? "98765 43210" : "Phone number")
        }
        value={text}
        disabled={disabled}
        aria-invalid={ariaInvalid}
        aria-describedby={[ariaDescribedBy, hintId].filter(Boolean).join(" ")}
        onChange={change}
      />
    </div>
  );
}

function CountryButton({
  country,
  disabled,
  inputRef,
  onChoose,
}: {
  country: PhoneCountry;
  disabled?: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onChoose: (iso: string) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // A failed load leaves the button closed, and the next press tries again
  // under a fresh lazy component.
  const [CountryMenu, setCountryMenu] = useState(() =>
    lazyRoute(loadCountryMenu),
  );
  const reset = () => {
    setMounted(false);
    setOpen(false);
    setCountryMenu(() => lazyRoute(loadCountryMenu));
  };
  const openMenu = () => {
    void countryMenuWarmup
      .preload()
      .then(() => {
        if (!alive.current) return;
        setMounted(true);
        setOpen(true);
      })
      .catch(() => {
        if (alive.current) reset();
      });
  };
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-slot="select-trigger"
        data-popup-open={open ? "" : undefined}
        className={cn(SELECT_TRIGGER_CLASS, "phone-field-code")}
        aria-label={`Country, ${countryName(country.iso)} +${country.code}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onPointerEnter={() => {
          void countryMenuWarmup.preload().catch(() => undefined);
        }}
        onClick={() => {
          if (open) setOpen(false);
          else openMenu();
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          openMenu();
        }}
      >
        <CodeWords country={country} />
      </button>
      {mounted && (
        <LazyLoadBoundary fallback={null} onError={reset}>
          <Suspense fallback={null}>
            <CountryMenu
              open={open}
              value={country.iso}
              onOpenChange={setOpen}
              onChoose={onChoose}
              anchorRef={buttonRef}
              inputRef={inputRef}
            />
          </Suspense>
        </LazyLoadBoundary>
      )}
    </>
  );
}
