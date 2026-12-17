import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ScanLine } from "lucide-react";
import {
  useCameraAvailability,
  useCameraScanSupported,
} from "@/ui/hooks/use-camera-available";
import { useCameraPermissionStatus } from "@/lib/device-permissions";
import { useFormFactor } from "@/ui/hooks/use-form-factor";
import {
  getKeyboardInsetState,
  subscribeKeyboardInsetState,
} from "@/ui/lib/keyboard-inset";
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
import { createLayoutFrame } from "@/ui/lib/layout-frame";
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

/** Sheet cards that dock one shared Scan weight button in their bottom strip:
 *  only a form dialog renders the strip the button portals into. */
const SHEET_HOST_SELECTOR = '[data-slot="dialog-content"]';

/** The strip a phone sheet keeps inside its card for the shared Scan button. */
const SCAN_SLOT_SELECTOR = '[data-slot="sheet-scan-slot"]';

type SheetScanEntry = {
  input: HTMLInputElement;
  label: string;
  /** Opens this field's scanner, or its camera prompt first on Android. */
  open: () => void;
  /** This field's scanner chunk is still arriving after a tap. */
  opening: boolean;
  /** This field's scanner or camera prompt is open. */
  overlayOpen: boolean;
};

type SheetScanRegistry = {
  /** Bumped whenever the sheet's weight fields or their scan state change. */
  version: number;
  /** The sheet's editable weight fields in mount order; the first owns the button. */
  entries: SheetScanEntry[];
  /** The sheet's most recently focused editable weight field, if still mounted. */
  lastFocused: SheetScanEntry | null;
  /** The shared button element, set while its owner renders it. */
  button: HTMLButtonElement | null;
  listeners: Set<() => void>;
};

const sheetRegistries = new WeakMap<Element, SheetScanRegistry>();

function ensureSheetRegistry(sheet: Element): SheetScanRegistry {
  let registry = sheetRegistries.get(sheet);
  if (!registry) {
    registry = {
      version: 0,
      entries: [],
      lastFocused: null,
      button: null,
      listeners: new Set(),
    };
    sheetRegistries.set(sheet, registry);
  }
  return registry;
}

function readSheetRegistry(sheet: Element): SheetScanRegistry | null {
  return sheetRegistries.get(sheet) ?? null;
}

function notifySheetScan(registry: SheetScanRegistry) {
  registry.version += 1;
  for (const listener of registry.listeners) listener();
}

/** Keeps every sheet weight field re-rendering with the shared button's state. */
function useSheetScanVersion(registry: SheetScanRegistry | null) {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!registry) return () => {};
      registry.listeners.add(listener);
      return () => {
        registry.listeners.delete(listener);
      };
    },
    [registry],
  );
  const getSnapshot = useCallback(() => registry?.version ?? 0, [registry]);
  useSyncExternalStore(subscribe, getSnapshot, () => 0);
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
 * and only fills the field. Phone docks one shared Scan weight button in a
 * sheet's bottom strip, or floats a pill above the keyboard on full pages;
 * wide keeps a small icon in the field.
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
  const phone = useFormFactor();
  const [focused, setFocused] = useState(false);
  const noteId = useId();
  const scanForId = useId();
  const cameraAvailability = useCameraAvailability();
  const cameraAvailable = cameraAvailability === true;
  const scanSupported = useCameraScanSupported();
  const [scanner, setScanner] = useState<{ Dialog: ScanDialog } | null>(null);
  const [open, setOpen] = useState(false);
  // True only while the scanner's code is still arriving, so a slow first
  // Scan shows that the tap landed instead of doing nothing.
  const [opening, setOpening] = useState(false);
  const [note, setNote] = useState<{ value: string; problem: string } | null>(
    null,
  );
  // The camera status alone: a permission check for another capability must
  // never re-render every weight field on the page.
  const cameraAccess = useCameraPermissionStatus();
  // Android: explain the camera before its system prompt.
  const needsCameraAccess =
    cameraAccess === "prompt" || cameraAccess === "denied";
  const [prompt, setPrompt] = useState<{ Sheet: PromptSheet } | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const activeNote = note && note.value === value ? note.problem : null;
  const editable = !readOnly && !disabled;
  const canScan = scanSupported && cameraAvailable && editable;
  // The phone sheet hosting this field, with the strip its card docks the
  // shared Scan button in; null on full pages and on hosts without the strip.
  const [scanSheet, setScanSheet] = useState<{
    sheet: Element;
    slot: Element;
  } | null>(null);
  // This field's entry in its sheet's registry, present while registered.
  const [scanEntry, setScanEntry] = useState<SheetScanEntry | null>(null);
  const showPill =
    phone && canScan && focused && !open && !promptOpen && !scanSheet;

  const startScan = useCallback(() => {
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
  }, [opening]);

  const askForCamera = useCallback(() => {
    void loadScanDialog().catch(() => {});
    loadPromptSheet().then(
      (component) => {
        setPrompt({ Sheet: component });
        setPromptOpen(true);
      },
      () => startScan(),
    );
  }, [startScan]);

  const use = (weight: FittedWeight) => {
    onChange(weight.value);
    setNote(
      weight.problem ? { value: weight.value, problem: weight.problem } : null,
    );
  };

  // A phone field inside a sheet never floats: the sheet docks one shared
  // Scan button in its own card instead. A host without the strip (a
  // standalone action sheet or an alert) keeps scanSheet null, so the
  // floating pill still serves the field. Layout timing puts the slot in
  // state before the first paint, so the button portals in with the sheet
  // instead of appearing one frame late.
  useLayoutEffect(() => {
    if (!phone) {
      setScanSheet(null);
      return;
    }
    const sheet = inputRef.current?.closest(SHEET_HOST_SELECTOR) ?? null;
    const slot = sheet?.querySelector(SCAN_SLOT_SELECTOR) ?? null;
    if (!sheet || !slot) {
      setScanSheet(null);
      return;
    }
    setScanSheet((current) =>
      current?.sheet === sheet ? current : { sheet, slot },
    );
  }, [phone]);

  // Register with the sheet's registry so its first mounted editable weight
  // field can render the one shared Scan button; every field feeds it a
  // target. Layout timing keeps the registry and the button in step with
  // the sheet's own pre-paint mount.
  useLayoutEffect(() => {
    const sheet = scanSheet;
    const input = inputRef.current;
    if (
      !phone ||
      !scanSupported ||
      !cameraAvailable ||
      !editable ||
      !sheet?.slot ||
      !input
    ) {
      return;
    }
    const registry = ensureSheetRegistry(sheet.sheet);
    const entry: SheetScanEntry = {
      input,
      label: "",
      open: () => {},
      opening: false,
      overlayOpen: false,
    };
    registry.entries.push(entry);
    if (registry.lastFocused === null && document.activeElement === input) {
      registry.lastFocused = entry;
    }
    notifySheetScan(registry);
    setScanEntry(entry);
    // The sheet has a weight to scan, so its reader is worth prefetching.
    void loadScanDialog().catch(() => {});
    return () => {
      registry.entries = registry.entries.filter(
        (candidate) => candidate !== entry,
      );
      if (registry.lastFocused === entry) {
        registry.lastFocused = registry.entries[0] ?? null;
      }
      notifySheetScan(registry);
      setScanEntry(null);
    };
  }, [phone, scanSupported, cameraAvailable, editable, scanSheet]);

  // Keep this field's registry entry live; the sheet's shared button reads
  // it before painting, so its label and state never lag a frame behind.
  useLayoutEffect(() => {
    const sheet = scanSheet?.sheet;
    if (!scanEntry || !sheet) return;
    scanEntry.label = label;
    scanEntry.open = needsCameraAccess ? askForCamera : startScan;
    scanEntry.opening = opening;
    scanEntry.overlayOpen = open || promptOpen;
    notifySheetScan(ensureSheetRegistry(sheet));
  }, [
    scanEntry,
    scanSheet,
    label,
    needsCameraAccess,
    opening,
    open,
    promptOpen,
    askForCamera,
    startScan,
  ]);

  const scanRegistry =
    scanSheet && scanEntry ? readSheetRegistry(scanSheet.sheet) : null;
  useSheetScanVersion(scanRegistry);

  // The scanner returns focus to whichever Scan control opened it: this
  // field's own trigger or pill, or the sheet's shared button when another
  // field owns it. Reading the element live keeps every case exact.
  const scanControlRef = useMemo<RefObject<HTMLButtonElement | null>>(
    () => ({
      get current() {
        const sheet = scanSheet?.sheet;
        return sheet
          ? (readSheetRegistry(sheet)?.button ?? null)
          : scanRef.current;
      },
    }),
    [scanSheet],
  );

  return (
    <>
      <InputGroup>
        <InputGroupInput
          ref={inputRef}
          value={value}
          readOnly={readOnly}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onFocus={(event) => {
            const sheet = scanSheet?.sheet;
            if (scanEntry && sheet) {
              const registry = readSheetRegistry(sheet);
              if (registry && registry.lastFocused !== scanEntry) {
                registry.lastFocused = scanEntry;
                notifySheetScan(registry);
              }
            }
            if (phone && canScan) {
              // The Scan action is one tap away while staff type, so start
              // its code now instead of on the tap that needs it.
              void loadScanDialog().catch(() => {});
            }
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            // The pill stays while focus moves straight onto it, which
            // screen readers can do before activating it.
            if (event.relatedTarget !== scanRef.current) {
              setFocused(false);
            }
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
        {editable &&
          !phone &&
          scanSupported &&
          cameraAvailability !== false && (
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
      {scanRegistry &&
        scanRegistry.entries[0] === scanEntry &&
        scanSheet?.slot && (
          <SheetScanButton slot={scanSheet.slot} registry={scanRegistry} />
        )}
      {showPill && (
        <ScanPill
          buttonRef={scanRef}
          fieldRef={inputRef}
          label={label}
          opening={opening}
          onScan={needsCameraAccess ? askForCamera : startScan}
          onEnter={() => setFocused(true)}
          onLeave={() => setFocused(false)}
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
          dismissFocus={scanControlRef}
        />
      )}
    </>
  );
}

/**
 * The one Scan weight button a phone sheet docks in its card. It targets the
 * field staff focused last (or the sheet's first weight field), stays visible
 * while any editable weight field remains, and hides only while a scanner or
 * camera prompt is open. Only the sheet's first mounted weight field renders
 * it; natural DOM order in the sheet's strip places it after the fields.
 */
function SheetScanButton({
  slot,
  registry,
}: {
  slot: Element;
  registry: SheetScanRegistry;
}) {
  const buttonId = useId();
  // The button cancels the pointerdown default to keep the field's focus and
  // keyboard, which also suppresses `:active`, so the echo comes from state.
  const [pressed, setPressed] = useState(false);
  const target = registry.lastFocused ?? registry.entries[0] ?? null;
  const overlayOpen = registry.entries.some((entry) => entry.overlayOpen);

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

  if (overlayOpen || !target) return null;

  return createPortal(
    <button
      ref={(node) => {
        registry.button = node;
      }}
      type="button"
      className="weight-scan-sheet-button"
      aria-describedby={buttonId}
      aria-busy={target.opening || undefined}
      data-pressed={pressed ? "" : undefined}
      // Keep focus, and so the keyboard, on the weight field while tapping.
      onPointerDown={(event) => {
        event.preventDefault();
        if (event.button === 0) setPressed(true);
      }}
      onPointerLeave={() => setPressed(false)}
      onPointerEnter={() => void loadScanDialog().catch(() => {})}
      onFocus={() => void loadScanDialog().catch(() => {})}
      onClick={() => target.open()}
    >
      {target.opening ? <Spinner aria-hidden /> : <ScanLine aria-hidden />}
      Scan weight
      <span id={buttonId} hidden>
        For {target.label}
      </span>
    </button>,
    slot,
  );
}

/**
 * Phone Scan action for full pages: floats just above the soft keyboard, or
 * above the page's bottom action bar while the keyboard is closed, for as
 * long as its weight field or the pill itself has focus. Sheets dock their
 * own in-card Scan button instead of floating one.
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
  onLeave: () => void;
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
    const actions = fieldRef.current
      ?.closest("[data-work-page]")
      ?.querySelector(".work-page-actions");
    let lastOffset = -1;
    const place = () => {
      // One shared keyboard store keeps the pill on the real keyboard edge in
      // every shell, including the edge-to-edge Android APK.
      const { inset, visibleBottom, fixedBottom } = getKeyboardInsetState();
      let anchor = visibleBottom;
      // A bottom bar still on screen stays clear; with the keyboard up it
      // may sit on the keyboard (a resized visual viewport) or behind it
      // (the Android APK keeps the window full-height).
      const bar = actions?.getBoundingClientRect();
      if (bar && bar.height > 0 && bar.top < visibleBottom) {
        anchor = inset > 0 ? Math.min(visibleBottom, bar.top) : bar.top;
      }
      const nextOffset = Math.max(0, Math.round(fixedBottom - anchor));
      if (nextOffset === lastOffset) return;
      lastOffset = nextOffset;
      pill.style.setProperty("--weight-scan-pill-offset", `${nextOffset}px`);
    };
    const scrollFrame = createLayoutFrame(place);
    place();
    const unsubscribeKeyboard = subscribeKeyboardInsetState(place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", scrollFrame.schedule, {
      capture: true,
      passive: true,
    });
    return () => {
      scrollFrame.cancel();
      unsubscribeKeyboard();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", scrollFrame.schedule, true);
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
          onLeave();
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
