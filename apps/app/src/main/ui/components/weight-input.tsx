import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ScanLine } from "lucide-react";
import { useCameraAvailability } from "@/ui/hooks/use-camera-available";
import { useDevicePermissions } from "@/lib/device-permissions";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/ui/components/ui/input-group";
import { FieldDescription } from "@/ui/components/ui/field";
import { Spinner } from "@/ui/components/ui/spinner";
import { toast } from "@/ui/components/toast";
import { cn } from "@/ui/lib/cn";
import type { FittedWeight, WeightUnit } from "@/ui/lib/weight-scan";
import "./weight-input.css";

type ScanDialog = typeof import("./weight-scan-dialog").WeightScanDialog;

type PromptSheet = typeof import("./android-permissions").PermissionPromptSheet;

let promptSheet: Promise<PromptSheet> | null = null;
function loadPromptSheet(): Promise<PromptSheet> {
  promptSheet ??= import("./android-permissions").then(
    (module) => module.PermissionPromptSheet,
    (error: unknown) => {
      promptSheet = null;
      throw error;
    },
  );
  return promptSheet;
}

// The scanner and its reader load only when staff first ask for them.
let scanDialog: Promise<ScanDialog> | null = null;
function loadScanDialog(): Promise<ScanDialog> {
  scanDialog ??= import("./weight-scan-dialog").then(
    (module) => module.WeightScanDialog,
    (error: unknown) => {
      scanDialog = null;
      throw error;
    },
  );
  return scanDialog;
}

/** Gap between the pill and the keyboard, bottom bar or sheet. */
const PILL_GAP = 12;

type BlurHandler = () => void;

const activePointers = new Set<number>();
const pendingPointerBlurs = new Set<BlurHandler>();
const sheetPillSpaces = new Map<symbol, number>();
let pointerListenerCount = 0;
let tapInFlight = false;
let safetyTimer: number | null = null;

/** A tap can deliver its click a task after it lifts; the collapse waits. */
const SAFETY_FLUSH_MS = 500;

function syncSheetPillSpace() {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  let maxSpace = 0;
  for (const space of sheetPillSpaces.values()) {
    if (space > maxSpace) maxSpace = space;
  }
  if (maxSpace > 0) {
    root.style.setProperty("--weight-scan-pill-space", `${maxSpace}px`);
  } else {
    root.style.removeProperty("--weight-scan-pill-space");
  }
}

function clearSafetyFlush() {
  if (safetyTimer === null) return;
  window.clearTimeout(safetyTimer);
  safetyTimer = null;
}

function flushPointerBlurs() {
  clearSafetyFlush();
  const handlers = [...pendingPointerBlurs];
  pendingPointerBlurs.clear();
  for (const handler of handlers) handler();
}

/** Covers a tap that never turns into a click, such as a cancelled gesture. */
function scheduleSafetyFlush() {
  if (safetyTimer !== null) return;
  safetyTimer = window.setTimeout(() => {
    safetyTimer = null;
    if (activePointers.size === 0) {
      tapInFlight = false;
      flushPointerBlurs();
    }
  }, SAFETY_FLUSH_MS);
}

function onWindowPointerDown(event: PointerEvent) {
  clearSafetyFlush();
  tapInFlight = true;
  activePointers.add(event.pointerId);
}

function onWindowPointerUp(event: PointerEvent) {
  activePointers.delete(event.pointerId);
  if (activePointers.size === 0) {
    scheduleSafetyFlush();
  }
}

function onWindowPointerCancel(event: PointerEvent) {
  activePointers.delete(event.pointerId);
  // A cancelled gesture never produces a click, so nothing is waiting.
  if (activePointers.size > 0) return;
  tapInFlight = false;
  flushPointerBlurs();
}

/**
 * The sheet gives up the pill's gap only once the tap has landed. Capture
 * marks the click as landed and queues a 0 ms fallback in case a handler stops
 * propagation; bubble flushes immediately once all click handlers finish.
 */
function onWindowClickCapture() {
  tapInFlight = false;
  if (pendingPointerBlurs.size > 0) {
    window.setTimeout(() => {
      if (
        !tapInFlight &&
        activePointers.size === 0 &&
        pendingPointerBlurs.size > 0
      ) {
        flushPointerBlurs();
      }
    }, 0);
  }
}

function onWindowClick() {
  tapInFlight = false;
  if (pendingPointerBlurs.size > 0) flushPointerBlurs();
}

function onWindowKeyDown(event: KeyboardEvent) {
  // Keyboard navigation supersedes any earlier tap that did not produce a click.
  if (event.key === "Tab" && activePointers.size === 0) {
    tapInFlight = false;
  }
}

function onWindowBlur() {
  activePointers.clear();
  // Leaving the app can dismiss the sheet without a click; keep the gap for
  // the moment a tap still needs it and collapse once nothing arrives.
  if (pendingPointerBlurs.size > 0) scheduleSafetyFlush();
}

function retainPointerTracking() {
  if (typeof window === "undefined") return () => {};
  if (pointerListenerCount === 0) {
    window.addEventListener("pointerdown", onWindowPointerDown, true);
    window.addEventListener("pointerup", onWindowPointerUp, true);
    window.addEventListener("pointercancel", onWindowPointerCancel, true);
    window.addEventListener("click", onWindowClickCapture, true);
    window.addEventListener("click", onWindowClick);
    window.addEventListener("keydown", onWindowKeyDown, true);
    window.addEventListener("blur", onWindowBlur);
  }
  pointerListenerCount += 1;
  return () => {
    pointerListenerCount -= 1;
    if (pointerListenerCount === 0) {
      window.removeEventListener("pointerdown", onWindowPointerDown, true);
      window.removeEventListener("pointerup", onWindowPointerUp, true);
      window.removeEventListener("pointercancel", onWindowPointerCancel, true);
      window.removeEventListener("click", onWindowClickCapture, true);
      window.removeEventListener("click", onWindowClick);
      window.removeEventListener("keydown", onWindowKeyDown, true);
      window.removeEventListener("blur", onWindowBlur);
      clearSafetyFlush();
      activePointers.clear();
      tapInFlight = false;
      pendingPointerBlurs.clear();
    }
  };
}

const TABBABLE_SELECTOR = [
  "a[href]",
  "button:not(:disabled)",
  'input:not(:disabled):not([type="hidden"])',
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "[tabindex]",
].join(", ");

function isTabbable(element: HTMLElement): boolean {
  if (element.tabIndex < 0) return false;
  if (element.matches(':disabled, [aria-disabled="true"]')) return false;
  if (element.closest("[hidden], [inert], [aria-hidden='true']")) return false;
  if (element.closest("fieldset:disabled")) return false;
  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return element.getClientRects().length > 0;
}

function focusNextTabbableAfter(
  field: HTMLInputElement | null,
  pill: HTMLButtonElement | null,
): boolean {
  if (!field) return false;
  const dialog = field.closest<HTMLElement>(
    '[role="dialog"], [role="alertdialog"]',
  );
  const scope = dialog ?? document.body;
  const candidates: HTMLElement[] = [];
  for (const node of scope.querySelectorAll(TABBABLE_SELECTOR)) {
    if (node instanceof HTMLElement && node !== pill && isTabbable(node)) {
      candidates.push(node);
    }
  }
  const index = candidates.indexOf(field);
  if (index === -1) return false;
  const next = candidates[index + 1] ?? (dialog ? candidates[0] : undefined);
  if (!next) return false;
  next.focus();
  return true;
}

/**
 * The one input for every weight staff can put on a scale. Typing works as in
 * any field; where a camera exists, a Scan action reads the scale's display
 * and only fills the field. Phone shows it as a pill floating above the soft
 * keyboard while the field or pill has focus; wide keeps a small icon in the
 * field.
 * Rules: spec.md "Weight scanning".
 */
export function WeightInput({
  label,
  value,
  onChange,
  unit = "kg",
  showUnit = false,
  readOnly,
  disabled,
  required,
  className,
  "aria-describedby": describedBy,
  "aria-required": ariaRequired,
  onFocus,
  onBlur,
  onKeyDown,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange"> & {
  /** The field's visible label, named in the scan action and screen. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit?: WeightUnit;
  /** Show the unit inside the field when the label does not already say it. */
  showUnit?: boolean;
  required?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const scanRef = useRef<HTMLButtonElement | null>(null);
  const pendingBlurRef = useRef<BlurHandler | null>(null);
  const phone = useFormFactor();
  const [focused, setFocused] = useState(false);
  const noteId = useId();
  const scanForId = useId();
  const cameraAvailability = useCameraAvailability();
  const cameraAvailable = cameraAvailability === true;
  const [scanner, setScanner] = useState<{ Dialog: ScanDialog } | null>(null);
  const [open, setOpen] = useState(false);
  // True only while the scanner's code is still arriving, so a slow first
  // Scan shows that the tap landed instead of doing nothing.
  const [opening, setOpening] = useState(false);
  const [note, setNote] = useState<{ value: string; problem: string } | null>(
    null,
  );
  const permissions = useDevicePermissions();
  const cameraAccess = permissions.supported
    ? permissions.statuses?.camera
    : undefined;
  // Android: explain the camera before its system prompt.
  const needsCameraAccess =
    cameraAccess === "prompt" || cameraAccess === "denied";
  const [prompt, setPrompt] = useState<{ Sheet: PromptSheet } | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const activeNote = note && note.value === value ? note.problem : null;
  const editable = !readOnly && !disabled;
  const canScan = cameraAvailable && editable;
  const showPill = phone && canScan && focused && !open && !promptOpen;

  const clearPendingBlur = useCallback(() => {
    if (!pendingBlurRef.current) return;
    pendingPointerBlurs.delete(pendingBlurRef.current);
    pendingBlurRef.current = null;
  }, []);

  useEffect(
    () => (phone && canScan ? retainPointerTracking() : undefined),
    [phone, canScan],
  );
  useEffect(() => clearPendingBlur, [clearPendingBlur]);

  const scheduleBlur = (relatedTarget: EventTarget | null) => {
    const isStillActive = () =>
      document.activeElement === inputRef.current ||
      document.activeElement === scanRef.current;
    // Screen readers can move focus onto the pill before activating it.
    if (relatedTarget === scanRef.current) return;
    // A tap elsewhere can move focus before its click is dispatched; the sheet
    // keeps the pill's gap until that click has landed.
    if (tapInFlight || activePointers.size > 0) {
      clearPendingBlur();
      const finish = () => {
        pendingBlurRef.current = null;
        if (!isStillActive()) setFocused(false);
      };
      pendingBlurRef.current = finish;
      pendingPointerBlurs.add(finish);
      return;
    }
    // Moving focus between weight fields keeps the sheet space open across the handoff.
    if (
      relatedTarget instanceof HTMLElement &&
      relatedTarget.dataset.weightInput === "true"
    ) {
      queueMicrotask(() => {
        if (!isStillActive()) setFocused(false);
      });
      return;
    }
    setFocused(false);
  };

  const startScan = () => {
    if (opening) return;
    setOpening(true);
    loadScanDialog()
      .then(
        (component) => {
          setScanner({ Dialog: component });
          setOpen(true);
        },
        () =>
          toast.error("Couldn't open the scanner", {
            description:
              "Check the connection and try again, or type the weight.",
          }),
      )
      .finally(() => setOpening(false));
  };

  const askForCamera = () => {
    void loadScanDialog().catch(() => {});
    loadPromptSheet().then(
      (component) => {
        setPrompt({ Sheet: component });
        setPromptOpen(true);
      },
      () => startScan(),
    );
  };

  const use = (weight: FittedWeight) => {
    onChange(weight.value);
    setNote(
      weight.problem ? { value: weight.value, problem: weight.problem } : null,
    );
  };

  return (
    <>
      <InputGroup>
        <InputGroupInput
          ref={inputRef}
          data-weight-input="true"
          value={value}
          readOnly={readOnly}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onFocus={(event) => {
            clearPendingBlur();
            if (phone && canScan) {
              flushPointerBlurs();
              // The phone pill is the only Scan control here, so start its
              // code while staff type instead of on the tap that needs it.
              void loadScanDialog().catch(() => {});
            }
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            scheduleBlur(event.relatedTarget);
            onBlur?.(event);
          }}
          onKeyDown={(event) => {
            if (
              canScan &&
              !event.defaultPrevented &&
              event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.shiftKey &&
              (event.key.toLowerCase() === "s" || event.code === "KeyS")
            ) {
              event.preventDefault();
              (needsCameraAccess ? askForCamera : startScan)();
              return;
            }
            if (
              showPill &&
              !event.defaultPrevented &&
              event.key === "Tab" &&
              !event.shiftKey &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              scanRef.current
            ) {
              event.preventDefault();
              scanRef.current.focus();
              return;
            }
            onKeyDown?.(event);
          }}
          inputMode="decimal"
          enterKeyHint="next"
          autoComplete="off"
          className={cn("h-full tabular-nums", className)}
          aria-keyshortcuts={canScan ? "Alt+S" : undefined}
          aria-required={ariaRequired ?? (required ? "true" : undefined)}
          aria-describedby={
            [describedBy, activeNote ? noteId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
          {...props}
        />
        {showUnit && (
          <InputGroupAddon
            align="inline-end"
            className="text-(length:--text-meta)"
          >
            {unit}
          </InputGroupAddon>
        )}
        {editable && !phone && cameraAvailability !== false && (
          <span className="weight-scan-slot order-last">
            {canScan && (
              <InputGroupButton
                ref={scanRef}
                size="icon-sm"
                className="weight-scan-trigger"
                aria-label="Scan from scale"
                aria-describedby={scanForId}
                aria-busy={opening || undefined}
                title="Scan from scale (Alt+S)"
                onPointerEnter={() => void loadScanDialog().catch(() => {})}
                onFocus={() => void loadScanDialog().catch(() => {})}
                onClick={needsCameraAccess ? askForCamera : startScan}
              >
                {opening ? (
                  <Spinner className="weight-scan-icon" aria-hidden />
                ) : (
                  <ScanLine className="weight-scan-icon" aria-hidden />
                )}
                <span id={scanForId} hidden>
                  For {label}
                </span>
              </InputGroupButton>
            )}
          </span>
        )}
      </InputGroup>
      {showPill && (
        <ScanPill
          buttonRef={scanRef}
          fieldRef={inputRef}
          label={label}
          opening={opening}
          onScan={needsCameraAccess ? askForCamera : startScan}
          onEnter={() => {
            clearPendingBlur();
            setFocused(true);
          }}
          onLeave={scheduleBlur}
        />
      )}
      {activeNote && (
        <FieldDescription id={noteId} className="weight-scan-note">
          {activeNote}
        </FieldDescription>
      )}
      {prompt && (
        <prompt.Sheet
          permission="camera"
          open={promptOpen}
          onOpenChange={setPromptOpen}
          onGranted={startScan}
          fallbackLabel="Type instead"
          fallbackFocus={inputRef}
        />
      )}
      {scanner && (
        <scanner.Dialog
          open={open}
          onOpenChange={setOpen}
          fieldLabel={label}
          unit={unit}
          onUse={use}
          returnFocus={inputRef}
          dismissFocus={scanRef}
        />
      )}
    </>
  );
}

/**
 * Phone Scan action: floats just above the soft keyboard (or above the page's
 * bottom action bar when the keyboard resizes the page) while its weight field
 * or the pill itself has focus. Inside a form sheet it opens a gap under the
 * sheet instead, so it never covers the sheet's fields or buttons.
 */
function ScanPill({
  buttonRef,
  fieldRef,
  label,
  opening,
  onScan,
  onEnter,
  onLeave,
}: {
  buttonRef: RefObject<HTMLButtonElement | null>;
  fieldRef: RefObject<HTMLInputElement | null>;
  label: string;
  /** The scanner's code is still arriving after a tap. */
  opening: boolean;
  onScan: () => void;
  onEnter: () => void;
  onLeave: (relatedTarget: EventTarget | null) => void;
}) {
  const pillId = useId();
  // The pill cancels the pointerdown default to keep the keyboard up, which
  // also suppresses `:active`, so its press echo is driven from state.
  const [pressed, setPressed] = useState(false);

  useEffect(() => {
    if (!pressed) return;
    const release = () => setPressed(false);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [pressed]);

  useLayoutEffect(() => {
    const pill = buttonRef.current;
    if (!pill) return;
    const holderId = Symbol();
    const inSheet = Boolean(
      fieldRef.current?.closest('[data-slot="dialog-content"]'),
    );
    const actions = fieldRef.current
      ?.closest("[data-work-page]")
      ?.querySelector(".work-page-actions");
    const viewport = window.visualViewport;
    const place = () => {
      // Pinch zoom also shrinks the visual viewport; only a keyboard counts.
      const visibleBottom =
        viewport && viewport.scale <= 1.01
          ? viewport.offsetTop + viewport.height
          : window.innerHeight;
      let anchor = visibleBottom;
      if (inSheet) {
        sheetPillSpaces.set(holderId, pill.offsetHeight + PILL_GAP);
        syncSheetPillSpace();
      } else {
        // A bottom bar still on screen (keyboard resized the page) stays clear.
        const bar = actions?.getBoundingClientRect();
        if (
          bar &&
          bar.height > 0 &&
          bar.top < visibleBottom &&
          bar.bottom > visibleBottom - pill.offsetHeight - PILL_GAP
        )
          anchor = bar.top;
      }
      pill.style.setProperty(
        "--weight-scan-pill-offset",
        `${Math.max(0, Math.round(window.innerHeight - anchor))}px`,
      );
    };
    place();
    // The sheet just gained the pill's height; keep the focused field in view.
    const reveal = inSheet
      ? requestAnimationFrame(() =>
          fieldRef.current?.scrollIntoView({ block: "nearest" }),
        )
      : 0;
    viewport?.addEventListener("resize", place);
    viewport?.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(reveal);
      viewport?.removeEventListener("resize", place);
      viewport?.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (sheetPillSpaces.delete(holderId)) {
        queueMicrotask(syncSheetPillSpace);
      }
    };
  }, [buttonRef, fieldRef]);

  return createPortal(
    <button
      ref={buttonRef}
      type="button"
      className="weight-scan-pill"
      aria-describedby={pillId}
      aria-busy={opening || undefined}
      data-pressed={pressed ? "" : undefined}
      // Keep focus, and so the keyboard, on the field while tapping.
      onPointerDown={(event) => {
        event.preventDefault();
        if (event.button === 0) setPressed(true);
      }}
      onPointerLeave={() => setPressed(false)}
      onClick={onScan}
      onFocus={onEnter}
      onKeyDown={(event) => {
        if (
          event.key !== "Tab" ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        ) {
          return;
        }
        if (event.shiftKey) {
          event.preventDefault();
          fieldRef.current?.focus();
          return;
        }
        if (focusNextTabbableAfter(fieldRef.current, buttonRef.current)) {
          event.preventDefault();
        }
      }}
      onBlur={(event) => {
        if (event.relatedTarget !== fieldRef.current) {
          onLeave(event.relatedTarget);
        }
      }}
    >
      {opening ? <Spinner aria-hidden /> : <ScanLine aria-hidden />}
      Scan weight
      <span id={pillId} hidden>
        For {label}
      </span>
    </button>,
    document.body,
  );
}
