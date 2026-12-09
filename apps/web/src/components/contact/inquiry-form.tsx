"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import { CircleCheck } from "lucide-react";
import { cn } from "@kataria-syntex/shared/cn";
import {
  INQUIRY_MAX_BYTES,
  inquirySchema,
  type InquiryInput,
} from "@kataria-syntex/shared/validation";
import { products } from "@kataria-syntex/shared/products";
import { ShadeSample } from "@/components/contact/shade-sample";
import { Button } from "@/components/ui/button";
import { copy } from "@/content/copy";
import { site } from "@/content/site";
import { browserTurnstileSource, createTurnstileLoader } from "@/lib/turnstile";

const text = copy.contact.form;

/** Width the managed widget asks for; narrower slots get the compact size. */
const TURNSTILE_NORMAL_WIDTH = 300;

const DRAFT_KEY = "ks-inquiry-draft";

/** The hydration snapshot never changes, so it has nothing to subscribe to. */
const subscribeToNothing = () => () => {};

const FIELDS = [
  "name",
  "company",
  "email",
  "phone",
  "country",
  "product",
  "shade",
  "quantity",
  "message",
] as const;
type FieldName = (typeof FIELDS)[number];
type FieldErrors = Partial<Record<FieldName, string>>;
type Status = "idle" | "sending" | "success" | "error";

const isField = (name: string): name is FieldName =>
  (FIELDS as readonly string[]).includes(name);

const productOptions = [
  ...products.map((product) => product.name),
  text.productOtherOption,
];

/** Reads the current field values straight from the form controls. */
function readValues(form: HTMLFormElement): Record<FieldName, string> {
  const data = new FormData(form);
  const values = {} as Record<FieldName, string>;
  for (const field of FIELDS) {
    const value = data.get(field);
    values[field] = typeof value === "string" ? value : "";
  }
  return values;
}

/** Field errors plus the schema's trimmed values, which are what we send. */
function validate(values: Record<FieldName, string>): {
  errors: FieldErrors;
  data: InquiryInput | null;
} {
  const parsed = inquirySchema.safeParse(values);
  if (parsed.success) return { errors: {}, data: parsed.data };
  const errors: FieldErrors = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0];
    if (typeof key === "string" && isField(key))
      errors[key] = text.fields[key].error;
  }
  return { errors, data: null };
}

function saveDraft(values: Record<FieldName, string>) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(values));
  } catch {
    // Storage can be blocked or full; the form still works without a draft.
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

/**
 * Fills empty controls from the saved draft, then applies `?product=` (a
 * product name or slug) and `?shade=` links from product and shade pages.
 */
function restoreDraft(form: HTMLFormElement) {
  let saved: Record<string, unknown> = {};
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      saved = parsed as Record<string, unknown>;
  } catch {
    // A corrupt or blocked draft starts the form empty.
  }
  const params = new URLSearchParams(window.location.search);
  const linkedProduct = params.get("product");
  const linkedShade = params.get("shade");
  const fromLink: Partial<Record<FieldName, string>> = {};
  if (linkedProduct) {
    const match = products.find(
      (product) =>
        product.slug === linkedProduct || product.name === linkedProduct,
    );
    if (match) fromLink.product = match.name;
  }
  if (linkedShade) fromLink.shade = linkedShade.slice(0, 40);

  for (const field of FIELDS) {
    const control = form.elements.namedItem(field);
    if (!(
      control instanceof HTMLInputElement ||
      control instanceof HTMLTextAreaElement ||
      control instanceof HTMLSelectElement
    ))
      continue;
    const linked = fromLink[field];
    const draft = saved[field];
    if (linked) control.value = linked;
    else if (!control.value && typeof draft === "string") {
      if (
        control instanceof HTMLSelectElement &&
        !productOptions.includes(draft)
      )
        continue;
      control.value = draft;
    }
  }
}

type ResponseBody = { ok?: unknown; fields?: unknown };

/** Write-on line under each slip entry; the cell carries the focus ring. */
const controlClass =
  "block w-full min-w-0 rounded-none border-0 border-b border-dashed border-ink/30 bg-transparent px-0 text-lg text-ink outline-none transition-colors duration-200 placeholder:text-ink-soft focus:border-solid focus:border-accent aria-invalid:border-solid aria-invalid:border-danger disabled:opacity-60";

/** Ruled writing lines for the message box, aligned to its line height. */
const ruledClass =
  "bg-[repeating-linear-gradient(to_bottom,transparent_0,transparent_calc(2rem-1px),var(--color-line)_calc(2rem-1px),var(--color-line)_2rem)] [background-attachment:local] leading-8";

type Span = "left" | "right" | "full";

const spanClass: Record<Span, string> = {
  left: "sm:border-r",
  right: "",
  full: "sm:col-span-2",
};

/**
 * One entry on the slip: a ruled cell with its visible label, the control,
 * an inline error and a hint. Focus outlines the whole cell in the accent;
 * an error marks the cell edge in the danger colour, with the text below.
 */
function Field({
  name,
  span,
  hint,
  error,
  required,
  children,
}: {
  name: FieldName;
  span: Span;
  hint?: string;
  error?: string;
  required?: boolean;
  children: (props: {
    id: string;
    name: FieldName;
    "aria-invalid": boolean | undefined;
    "aria-describedby": string | undefined;
    required: boolean | undefined;
  }) => ReactNode;
}) {
  const id = `inquiry-${name}`;
  const described =
    [error ? `${id}-error` : null, hint ? `${id}-hint` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1 border-b border-line px-4 py-4 transition-[background-color,box-shadow] duration-200 has-[:focus-visible]:bg-bg has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-accent has-[[aria-invalid=true]]:shadow-[inset_4px_0_0_var(--color-danger)] md:px-6",
        spanClass[span],
      )}
    >
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        {text.fields[name].label}
      </label>
      {children({
        id,
        name,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": described,
        required: required || undefined,
      })}
      {error ? (
        <p id={`${id}-error`} className="text-sm font-semibold text-danger">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-soft">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** A titled block of entries on the slip. */
function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="float-left w-full border-b border-ink bg-surface-sunken px-4 py-2 type-label text-ink md:px-6">
        {legend}
      </legend>
      <div className="clear-both grid sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

/**
 * The inquiry form, laid out as a requirement slip with the chosen shade
 * tied on as a real sample. Validation is shared with the server
 * (`inquirySchema`), Cloudflare Turnstile guards the endpoint and a hidden
 * `website` honeypot filters bots. Controls are uncontrolled, so a failed
 * send keeps every value in place for a retry; a draft is also kept on this
 * device.
 *
 * The form posts nothing until the handler is live: the submit button stays
 * disabled until hydration, and the native fallback is a POST, so no field
 * value can reach a URL, referrer or history entry. Without JavaScript the
 * slip shows the direct phone and WhatsApp options instead.
 */
export function InquiryForm() {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const formRef = useRef<HTMLFormElement>(null);
  const challengeRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<string | null>(null);
  const tokenRef = useRef("");
  const [status, setStatus] = useState<Status>("idle");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [challengeFailed, setChallengeFailed] = useState(false);
  const [challengeAttempt, setChallengeAttempt] = useState(0);
  const [compactChallenge, setCompactChallenge] = useState(false);
  const [shadeCode, setShadeCode] = useState("");
  const focusField = useRef<FieldName | null>(null);
  // No store to read: the client snapshot is simply "React has taken over".
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );

  const showForm = status !== "success";

  useEffect(() => {
    const form = formRef.current;
    if (!showForm || !form) return;
    restoreDraft(form);
    // Show the sample for a restored or linked shade code.
    form.dispatchEvent(new Event("input", { bubbles: true }));
  }, [showForm]);

  // Focus lands after React commits, so the re-enabled field and its error
  // text are in the document when the browser moves focus.
  useEffect(() => {
    const field = focusField.current;
    if (!field) return;
    focusField.current = null;
    document.getElementById(`inquiry-${field}`)?.focus();
  });

  // The compact widget is taller and narrower; measure the slot it fills.
  useEffect(() => {
    if (!siteKey || !showForm) return;
    const target = challengeRef.current;
    if (!target) return;
    const measure = () => {
      const width = target.clientWidth;
      if (width === 0) return;
      setCompactChallenge(width < TURNSTILE_NORMAL_WIDTH);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, [siteKey, showForm]);

  useEffect(() => {
    if (!siteKey || !showForm) return;
    const target = challengeRef.current;
    if (!target) return;
    let active = true;
    const loader = createTurnstileLoader(browserTurnstileSource());
    void loader.load().then((loaded) => {
      const api = window.turnstile;
      if (!active) return;
      if (!loaded || !api) {
        setChallengeFailed(true);
        return;
      }
      widgetRef.current = api.render(target, {
        sitekey: siteKey,
        action: "inquiry",
        size: compactChallenge ? "compact" : "normal",
        callback: (token) => {
          tokenRef.current = token;
          setChallengeFailed(false);
        },
        "expired-callback": () => {
          tokenRef.current = "";
        },
        "error-callback": () => {
          tokenRef.current = "";
          setChallengeFailed(true);
        },
      });
    });
    return () => {
      active = false;
      if (widgetRef.current) window.turnstile?.remove(widgetRef.current);
      widgetRef.current = null;
      tokenRef.current = "";
    };
  }, [siteKey, showForm, challengeAttempt, compactChallenge]);

  const resetChallenge = () => {
    tokenRef.current = "";
    if (widgetRef.current) window.turnstile?.reset(widgetRef.current);
  };

  const onInput = (event: FormEvent<HTMLFormElement>) => {
    const form = event.currentTarget;
    const values = readValues(form);
    saveDraft(values);
    setShadeCode(values.shade);
    const target = event.target;
    if (
      (target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement) &&
      isField(target.name) &&
      errors[target.name]
    ) {
      const name = target.name;
      if (!validate(values).errors[name])
        setErrors((current) => ({ ...current, [name]: undefined }));
    }
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = readValues(form);
    const { errors: fieldErrors, data } = validate(values);
    setErrors(fieldErrors);
    if (!data) {
      setFormError(text.fixFields);
      setStatus("error");
      focusField.current = FIELDS.find((field) => fieldErrors[field]) ?? null;
      return;
    }
    if (siteKey && !tokenRef.current) {
      setFormError(
        challengeFailed
          ? text.securityCheckUnavailable
          : text.securityCheckRequired,
      );
      setStatus("error");
      return;
    }

    const website = new FormData(form).get("website");
    // Send the schema's trimmed values, so padded text cannot pass checks
    // here and then exceed the server's body limit.
    const payload = JSON.stringify({
      ...data,
      website: typeof website === "string" ? website : "",
      turnstileToken: tokenRef.current,
    });
    if (new TextEncoder().encode(payload).length > INQUIRY_MAX_BYTES) {
      setFormError(text.tooLong);
      setStatus("error");
      return;
    }
    setFormError(null);
    setStatus("sending");
    try {
      const response = await fetch("/api/inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      });
      let body: ResponseBody = {};
      try {
        const parsed: unknown = await response.json();
        if (parsed && typeof parsed === "object") body = parsed;
      } catch {
        // A non-JSON failure falls through to the status-based message.
      }
      if (response.ok && body.ok === true) {
        clearDraft();
        form.reset();
        setShadeCode("");
        setErrors({});
        setStatus("success");
        return;
      }
      const serverFields =
        body.fields && typeof body.fields === "object" ? body.fields : null;
      const serverErrors: FieldErrors = {};
      if (serverFields)
        for (const key of Object.keys(serverFields))
          if (isField(key)) serverErrors[key] = text.fields[key].error;
      setErrors(serverErrors);
      if (Object.keys(serverErrors).length > 0) {
        setFormError(text.fixFields);
        focusField.current =
          FIELDS.find((field) => serverErrors[field]) ?? null;
      } else if (response.status === 422)
        setFormError(
          siteKey ? text.securityCheckRequired : text.securityCheckUnavailable,
        );
      else if (response.status === 403) setFormError(text.securityCheckFailed);
      else if (response.status === 429) setFormError(text.rateLimited);
      else setFormError(text.errorBody);
      setStatus("error");
    } catch {
      setFormError(text.networkError);
      setStatus("error");
    } finally {
      resetChallenge();
    }
  };

  if (status === "success") {
    return (
      <div
        role="status"
        className="overflow-hidden rounded-card border-2 border-ink bg-surface"
      >
        <div className="flex items-center gap-3 border-b-2 border-ink bg-surface-sunken px-4 py-2 md:px-6">
          <CircleCheck aria-hidden="true" className="size-5 text-success" />
          <p className="type-label text-ink">{text.slipHeading}</p>
        </div>
        <div className="flex flex-col items-start gap-4 p-4 md:p-8">
          <h2 className="type-display-3">{text.successHeading}</h2>
          <p className="max-w-lg type-lede text-pretty text-ink-soft">
            {text.successBody}
          </p>
          <Button
            variant="ghost"
            className="mt-2"
            onClick={() => {
              setFormError(null);
              setStatus("idle");
            }}
          >
            {text.sendAnother}
          </Button>
        </div>
      </div>
    );
  }

  const sending = status === "sending";
  const hint = (name: FieldName) => {
    const field = text.fields[name];
    return "hint" in field ? field.hint : undefined;
  };

  return (
    <form
      ref={formRef}
      noValidate
      method="post"
      action="/api/inquiry"
      onSubmit={onSubmit}
      onInput={onInput}
      aria-busy={sending || undefined}
      aria-labelledby="slip-heading"
      className="overflow-hidden rounded-card border-2 border-ink bg-surface"
    >
      <div className="grid border-b-2 border-ink sm:grid-cols-[minmax(0,1fr)_minmax(0,19rem)]">
        <div className="p-4 md:p-6">
          <h2 id="slip-heading" className="type-display-3">
            {text.slipHeading}
          </h2>
          <p className="mt-2 text-pretty text-ink-soft">{text.slipTo}</p>
        </div>
        <ShadeSample
          code={shadeCode}
          className="border-t border-line bg-bg sm:border-t-0 sm:border-l-2 sm:border-l-ink"
        />
      </div>

      <fieldset disabled={sending} className="min-w-0">
        <Group legend={text.buyerGroup}>
          <Field name="name" span="left" error={errors.name} required>
            {(props) => (
              <input
                {...props}
                type="text"
                autoComplete="name"
                className={cn(controlClass, "h-11")}
              />
            )}
          </Field>
          <Field
            name="company"
            span="right"
            hint={hint("company")}
            error={errors.company}
          >
            {(props) => (
              <input
                {...props}
                type="text"
                autoComplete="organization"
                className={cn(controlClass, "h-11")}
              />
            )}
          </Field>
          <Field name="email" span="left" error={errors.email} required>
            {(props) => (
              <input
                {...props}
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="off"
                spellCheck={false}
                className={cn(controlClass, "h-11")}
              />
            )}
          </Field>
          <Field
            name="phone"
            span="right"
            hint={hint("phone")}
            error={errors.phone}
          >
            {(props) => (
              <input
                {...props}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className={cn(controlClass, "h-11 tnum")}
              />
            )}
          </Field>
        </Group>

        <Group legend={text.yarnGroup}>
          <Field
            name="product"
            span="left"
            hint={hint("product")}
            error={errors.product}
          >
            {(props) => (
              <select
                {...props}
                defaultValue=""
                className={cn(controlClass, "h-11 cursor-pointer")}
              >
                <option value="">{text.productPlaceholder}</option>
                {productOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            name="shade"
            span="right"
            hint={hint("shade")}
            error={errors.shade}
          >
            {(props) => (
              <input
                {...props}
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className={cn(controlClass, "h-11 font-mono")}
              />
            )}
          </Field>
          <Field
            name="quantity"
            span="left"
            hint={hint("quantity")}
            error={errors.quantity}
          >
            {(props) => (
              <input
                {...props}
                type="text"
                autoComplete="off"
                className={cn(controlClass, "h-11")}
              />
            )}
          </Field>
          <Field
            name="country"
            span="right"
            hint={hint("country")}
            error={errors.country}
          >
            {(props) => (
              <input
                {...props}
                type="text"
                autoComplete="address-level2"
                className={cn(controlClass, "h-11")}
              />
            )}
          </Field>
          <Field
            name="message"
            span="full"
            hint={hint("message")}
            error={errors.message}
            required
          >
            {(props) => (
              <textarea
                {...props}
                rows={5}
                className={cn(
                  controlClass,
                  ruledClass,
                  "min-h-40 resize-y border-b-0 py-0",
                )}
              />
            )}
          </Field>
        </Group>

        {/* Honeypot: hidden from people and assistive tech, filled by bots. */}
        <div
          aria-hidden="true"
          className="absolute -left-[9999px] h-px w-px overflow-hidden"
        >
          <label htmlFor="inquiry-website">{text.fields.website.label}</label>
          <input
            id="inquiry-website"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
          />
        </div>
      </fieldset>

      <div className="grid gap-5 border-t-2 border-dashed border-ink p-4 md:p-6">
        {siteKey ? (
          // Turnstile measures 300x65 as normal and 150x140 as compact.
          <div
            ref={challengeRef}
            className={compactChallenge ? "min-h-[140px]" : "min-h-[65px]"}
          />
        ) : null}
        {!siteKey || challengeFailed ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-sm text-ink-soft">
              {text.securityCheckUnavailable}
            </p>
            {siteKey ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setChallengeFailed(false);
                  setChallengeAttempt((attempt) => attempt + 1);
                }}
              >
                {text.securityCheckRetry}
              </Button>
            ) : null}
          </div>
        ) : null}

        <div aria-live="assertive" className="empty:hidden">
          {status === "error" && formError ? (
            <div role="alert" className="border-l-4 border-danger bg-bg p-4">
              <p className="font-semibold text-danger">{text.errorHeading}</p>
              <p className="mt-1 text-pretty text-ink">{formError}</p>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-4 sm:flex-row-reverse sm:items-center sm:justify-between">
          <Button
            type="submit"
            size="lg"
            disabled={sending || !hydrated}
            className="self-start sm:self-auto"
          >
            {sending
              ? text.sending
              : status === "error" && formError !== text.fixFields
                ? text.retry
                : text.submit}
          </Button>
          <p className="max-w-md text-sm text-pretty text-ink-soft">
            {text.privacyNote}
          </p>
        </div>

        {/* Without JavaScript nothing is sent: the slip points at the desk. */}
        <noscript>
          <div className="border-l-4 border-ink bg-bg p-4">
            <p className="font-semibold text-ink">{text.noScriptHeading}</p>
            <p className="mt-1 text-pretty text-ink-soft">
              {text.noScriptBody}
            </p>
            <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 font-semibold">
              <a
                href={`tel:${site.contact.phoneHref}`}
                className="inline-flex min-h-11 items-center text-accent"
              >
                {text.noScriptCall}
              </a>
              <a
                href={site.contact.whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center text-accent"
              >
                {text.noScriptWhatsapp}
              </a>
            </p>
          </div>
        </noscript>
      </div>
    </form>
  );
}
