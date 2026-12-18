import { useId, useRef, type CSSProperties } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import { hapticTap, supportsHaptics } from "@/lib/platform";
import {
  BORDER_CONTRASTS,
  CONTRAST_COLORS,
  CONTRASTS,
  DEFAULT_BORDER_CONTRAST,
  DEFAULT_CONTRAST,
  DEFAULT_CONTRAST_COLOR,
  DEFAULT_TEXT_SIZE,
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  TEXT_SIZE_PRESETS,
  TEXT_SIZE_STEP,
  setHapticsEnabled,
} from "@/ui/lib/appearance";
import { useLiveReducedMotion } from "@/ui/lib/motion";
import { useHapticsEnabled, useTheme } from "@/ui/hooks/use-theme";
import "./appearance-settings.css";

const TEXT_SIZE_STOPS = Array.from(
  { length: (MAX_TEXT_SIZE - MIN_TEXT_SIZE) / TEXT_SIZE_STEP + 1 },
  (_, index) => MIN_TEXT_SIZE + index * TEXT_SIZE_STEP,
);

const DOUBLE_TAP_MS = 400;
const DOUBLE_TAP_SLOP_PX = 10;
const POINTER_DRAG_SLOP_PX = 6;
const DEFAULT_THUMB_PX = 22;
const THUMB_HIT_SLOP_PX = 6;

const textFraction = (size: number) =>
  (size - MIN_TEXT_SIZE) / (MAX_TEXT_SIZE - MIN_TEXT_SIZE);

function textSizeCaption(size: number) {
  if (size === DEFAULT_TEXT_SIZE) return "Standard size";
  return size > DEFAULT_TEXT_SIZE ? "Larger text" : "Smaller text";
}

/** Text size: stepped slider with marks, quick sizes, minus and plus. */
export function TextSizeControl() {
  const { textSize, setTextSize, resetTextSize } = useTheme();
  const id = useId();
  const titleId = `${id}-title`;
  const rangeId = `${id}-range`;
  const hintId = `${id}-hint`;
  const captionId = `${id}-caption`;
  const isDefault = textSize === DEFAULT_TEXT_SIZE;
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const pointerGesture = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startValue: number;
    onThumb: boolean;
    moved: boolean;
  } | null>(null);
  return (
    <section
      id="setting-text-size"
      className="appearance-section"
      aria-labelledby={titleId}
    >
      <h3 id={titleId} className="appearance-legend">
        Text size
      </h3>
      <p id={hintId} className="appearance-hint">
        Drag the slider or tap a quick size.
      </p>
      <div
        className="text-size-control"
        style={{ "--text-fraction": textFraction(textSize) } as CSSProperties}
      >
        <div className="text-size-control-heading">
          <div
            className="text-size-readout"
            onDoubleClick={resetTextSize}
            title="Double-click to go back to 100%"
          >
            <output htmlFor={rangeId} className="text-size-value">
              {textSize}%
            </output>
            <span id={captionId} className="text-size-caption">
              {textSizeCaption(textSize)}
            </span>
          </div>
          {/* The reset only exists once the size differs, so it never renders as
              a dead greyed-out control; its box stays reserved to keep the
              heading row still, and a focused button stays visible until focus
              leaves it. */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="appearance-reset"
            data-at-default={isDefault || undefined}
            onClick={resetTextSize}
            aria-label="Reset text size to 100 percent"
          >
            <RotateCcw aria-hidden="true" />
            Reset
          </Button>
        </div>
        <div className="text-size-stepper">
          <Button
            type="button"
            variant="outline"
            size="icon"
            shape="circle"
            className="text-size-step-button"
            aria-label="Decrease text size"
            disabled={textSize <= MIN_TEXT_SIZE}
            onClick={() => setTextSize(textSize - TEXT_SIZE_STEP)}
          >
            <Minus aria-hidden="true" />
          </Button>
          <div className="text-size-track">
            <input
              id={rangeId}
              className="text-size-range"
              type="range"
              min={MIN_TEXT_SIZE}
              max={MAX_TEXT_SIZE}
              step={TEXT_SIZE_STEP}
              value={textSize}
              aria-label="Text size"
              aria-valuetext={`${textSize} percent`}
              aria-describedby={`${captionId} ${hintId}`}
              onChange={(event) => setTextSize(Number(event.target.value))}
              onPointerDown={(event) => {
                if (event.button !== 0) {
                  pointerGesture.current = null;
                  lastTap.current = null;
                  return;
                }
                const rect = event.currentTarget.getBoundingClientRect();
                const thumbPx =
                  parseFloat(
                    getComputedStyle(event.currentTarget).getPropertyValue(
                      "--text-thumb",
                    ),
                  ) || DEFAULT_THUMB_PX;
                const thumbCenterX =
                  rect.left +
                  thumbPx / 2 +
                  (rect.width - thumbPx) * textFraction(textSize);
                const onThumb =
                  Math.abs(event.clientX - thumbCenterX) <=
                  thumbPx / 2 + THUMB_HIT_SLOP_PX;
                pointerGesture.current = {
                  pointerId: event.pointerId,
                  startX: event.clientX,
                  startY: event.clientY,
                  startValue: textSize,
                  onThumb,
                  moved: false,
                };
                if (!onThumb) lastTap.current = null;
              }}
              onPointerMove={(event) => {
                const gesture = pointerGesture.current;
                if (!gesture || gesture.pointerId !== event.pointerId) return;
                if (
                  Math.hypot(
                    event.clientX - gesture.startX,
                    event.clientY - gesture.startY,
                  ) > POINTER_DRAG_SLOP_PX
                ) {
                  gesture.moved = true;
                  lastTap.current = null;
                }
              }}
              onPointerCancel={() => {
                pointerGesture.current = null;
                lastTap.current = null;
              }}
              onPointerUp={(event) => {
                // Range inputs do not report double-clicks, so only two
                // stationary taps on the handle itself reset to 100%.
                const gesture = pointerGesture.current;
                pointerGesture.current = null;
                if (
                  !gesture ||
                  gesture.pointerId !== event.pointerId ||
                  !gesture.onThumb ||
                  gesture.moved ||
                  Math.hypot(
                    event.clientX - gesture.startX,
                    event.clientY - gesture.startY,
                  ) > POINTER_DRAG_SLOP_PX ||
                  Number(event.currentTarget.value) !== gesture.startValue
                ) {
                  lastTap.current = null;
                  return;
                }
                const previous = lastTap.current;
                if (
                  previous &&
                  event.timeStamp - previous.time < DOUBLE_TAP_MS &&
                  Math.hypot(
                    event.clientX - previous.x,
                    event.clientY - previous.y,
                  ) < DOUBLE_TAP_SLOP_PX
                ) {
                  lastTap.current = null;
                  resetTextSize();
                  return;
                }
                lastTap.current = {
                  time: event.timeStamp,
                  x: event.clientX,
                  y: event.clientY,
                };
              }}
            />
            <span className="text-size-ticks" aria-hidden="true">
              {TEXT_SIZE_STOPS.map((stop) => (
                <span
                  key={stop}
                  className="text-size-tick"
                  data-major={
                    (TEXT_SIZE_PRESETS as readonly number[]).includes(stop) ||
                    undefined
                  }
                  data-default={stop === DEFAULT_TEXT_SIZE || undefined}
                  data-filled={stop <= textSize || undefined}
                  style={{ "--tick-at": textFraction(stop) } as CSSProperties}
                />
              ))}
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon"
            shape="circle"
            className="text-size-step-button"
            aria-label="Increase text size"
            disabled={textSize >= MAX_TEXT_SIZE}
            onClick={() => setTextSize(textSize + TEXT_SIZE_STEP)}
          >
            <Plus aria-hidden="true" />
          </Button>
        </div>
        <div
          className="text-size-presets"
          role="group"
          aria-label="Quick text sizes"
        >
          {TEXT_SIZE_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="text-size-preset"
              aria-pressed={preset === textSize}
              aria-label={`${preset} percent${preset === DEFAULT_TEXT_SIZE ? ", standard size" : ""}`}
              onClick={() => setTextSize(preset)}
            >
              {preset}%
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/** A small stock card that shows the current text size and contrast. */
export function AppearancePreview() {
  const titleId = useId();
  return (
    <section
      id="setting-preview"
      className="appearance-section"
      aria-labelledby={titleId}
    >
      <h3 id={titleId} className="appearance-legend">
        Preview
      </h3>
      <p className="appearance-hint">
        Changes with text size, theme and contrast.
      </p>
      <div
        className="appearance-preview"
        role="img"
        aria-label="Sample stock card drawn with your text size and contrast"
      >
        <span className="appearance-preview-card">
          <span className="appearance-preview-head">
            <span className="appearance-preview-title">
              Lot 2417 · Cotton 30s
            </span>
            <span className="appearance-preview-pill">In stock</span>
          </span>
          <span className="appearance-preview-body">
            Raw white yarn, 12 bags on rack B.
          </span>
          <span className="appearance-preview-meta">
            Received 24 Nov · Checked by store
          </span>
          <span className="appearance-preview-field">
            <span className="appearance-preview-field-label">Net weight</span>
            <span className="appearance-preview-field-value">142.50 kg</span>
          </span>
          <span className="appearance-preview-foot">
            <span className="appearance-preview-chip">Dyeing</span>
            <span className="appearance-preview-chip">Job work</span>
            <span className="appearance-preview-focus">Save</span>
          </span>
        </span>
        <span className="appearance-preview-peek">
          <span className="appearance-preview-title">Lot 2418 · Viscose</span>
          <span className="appearance-preview-meta">
            Sent for dyeing · 86.00 kg
          </span>
        </span>
        <span className="appearance-preview-surface-stage">
          <span className="appearance-preview-bar">
            <span>2 lots</span>
            <span className="appearance-preview-bar-total">228.50 kg</span>
          </span>
        </span>
      </div>
    </section>
  );
}

type ChoiceOption<T extends string> = {
  value: T;
  label: string;
  description: string;
};

function ContrastChoices<T extends string>({
  title,
  name,
  options,
  value,
  onChange,
  sample,
}: {
  title: string;
  name: string;
  options: readonly ChoiceOption<T>[];
  value: T;
  onChange: (value: T) => void;
  sample: "text" | "border";
}) {
  const id = useId();
  const selected = options.find((option) => option.value === value);
  return (
    <fieldset className="contrast-group" aria-describedby={`${id}-hint`}>
      <legend className="contrast-group-title">{title}</legend>
      <div className="contrast-choices" data-count={options.length}>
        {options.map((option) => (
          <label key={option.value} className="contrast-choice">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="sr-only"
              aria-describedby={`${id}-${option.value}`}
            />
            <span
              className="contrast-sample"
              data-sample={sample}
              data-level={option.value}
              aria-hidden="true"
            >
              {sample === "text" ? (
                <>
                  <span className="contrast-sample-glyph">Aa</span>
                  <span className="contrast-sample-lines">
                    <span />
                    <span />
                  </span>
                </>
              ) : (
                <span className="contrast-sample-box" />
              )}
            </span>
            <span className="contrast-choice-label">{option.label}</span>
          </label>
        ))}
      </div>
      {options.map((option) => (
        <span key={option.value} id={`${id}-${option.value}`} hidden>
          {option.description}
        </span>
      ))}
      <p id={`${id}-hint`} className="contrast-group-hint">
        {selected?.description}
      </p>
    </fieldset>
  );
}

/** App contrast, border contrast, contrast color and solid surfaces. */
export function ContrastSettings() {
  const {
    contrast,
    setContrast,
    borderContrast,
    setBorderContrast,
    contrastColor,
    setContrastColor,
    solidSurfaces,
    setSolidSurfaces,
    resetContrast,
  } = useTheme();
  const id = useId();
  const changed =
    contrast !== DEFAULT_CONTRAST ||
    borderContrast !== DEFAULT_BORDER_CONTRAST ||
    contrastColor !== DEFAULT_CONTRAST_COLOR ||
    solidSurfaces;
  // High and Maximum always use solid surfaces; the switch shows that.
  const solidFromContrast = contrast !== DEFAULT_CONTRAST;
  const selectedColor = CONTRAST_COLORS.find(
    (option) => option.value === contrastColor,
  );
  return (
    <section
      id="setting-contrast"
      className="appearance-section"
      aria-labelledby={`${id}-title`}
    >
      <div className="appearance-section-head">
        <h3 id={`${id}-title`} className="appearance-legend">
          Contrast
        </h3>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="appearance-reset"
          disabled={!changed}
          onClick={resetContrast}
        >
          <RotateCcw aria-hidden="true" />
          Reset contrast
        </Button>
      </div>
      <p className="appearance-hint">
        Make text, lines and surfaces easier to tell apart. Saved on this
        device.
      </p>
      <div className="contrast-panel">
        <ContrastChoices
          title="App contrast"
          name="appearance-contrast"
          options={CONTRASTS}
          value={contrast}
          onChange={setContrast}
          sample="text"
        />
        <ContrastChoices
          title="Border contrast"
          name="appearance-border-contrast"
          options={BORDER_CONTRASTS}
          value={borderContrast}
          onChange={setBorderContrast}
          sample="border"
        />
        <fieldset
          className="contrast-group"
          aria-describedby={`${id}-color-hint`}
        >
          <legend className="contrast-group-title">Contrast color</legend>
          <div className="contrast-colors">
            {CONTRAST_COLORS.map((option) => (
              <label
                key={option.value}
                className="contrast-color-option"
                title={option.description}
              >
                <input
                  type="radio"
                  name="appearance-contrast-color"
                  value={option.value}
                  checked={contrastColor === option.value}
                  onChange={() => setContrastColor(option.value)}
                  className="sr-only"
                  aria-describedby={`${id}-color-${option.value}`}
                />
                <span
                  className="contrast-swatch"
                  data-color={option.value}
                  aria-hidden="true"
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
          {CONTRAST_COLORS.map((option) => (
            <span key={option.value} id={`${id}-color-${option.value}`} hidden>
              {option.description}
            </span>
          ))}
          <p id={`${id}-color-hint`} className="contrast-group-hint">
            {selectedColor?.description}
          </p>
        </fieldset>
        <div className="contrast-group contrast-switch-row">
          <div className="min-w-0 flex-1">
            <p id={`${id}-solid`} className="contrast-group-title">
              Solid surfaces
            </p>
            <p id={`${id}-solid-hint`} className="contrast-group-hint">
              {solidFromContrast
                ? "Always on with High and Maximum contrast."
                : "Turns off see-through glass on bars, menus and popups."}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            className="appearance-switch"
            aria-checked={solidSurfaces || solidFromContrast}
            aria-labelledby={`${id}-solid`}
            aria-describedby={`${id}-solid-hint`}
            disabled={solidFromContrast}
            onClick={() => setSolidSurfaces(!solidSurfaces)}
          >
            <span className="appearance-switch-thumb" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}

/** Haptic feedback: light vibration on taps, scans and alerts when this
 *  device supports it. One heading, one card: the switch row states the
 *  current value so the heading never repeats inside the card. A host
 *  without vibration gets a disabled switch and a plain note, so the
 *  setting never advertises feedback that cannot fire. */
export function HapticSettings() {
  const hapticsEnabled = useHapticsEnabled();
  const reducedMotion = useLiveReducedMotion();
  const supported = supportsHaptics();
  const id = useId();
  return (
    <section
      id="setting-haptics"
      className="appearance-section"
      aria-labelledby={`${id}-title`}
    >
      <h3 id={`${id}-title`} className="appearance-legend">
        Haptic feedback
      </h3>
      <p className="appearance-hint">
        {supported
          ? reducedMotion
            ? "Light vibration on taps, scans, and alerts. Light taps pause while the device asks for reduced motion; alerts still vibrate."
            : "Light vibration on taps, scans, and alerts when supported by this device."
          : "Not available in this browser or device."}
      </p>
      <div className="contrast-panel">
        <div className="contrast-group contrast-switch-row">
          <p id={`${id}-state`} className="contrast-group-title min-w-0 flex-1">
            {supported ? (hapticsEnabled ? "On" : "Off") : "Unavailable"}
          </p>
          <button
            type="button"
            role="switch"
            className="appearance-switch"
            aria-checked={supported && hapticsEnabled}
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-state`}
            disabled={!supported}
            onClick={() => {
              const next = !hapticsEnabled;
              setHapticsEnabled(next);
              if (next) hapticTap();
            }}
          >
            <span className="appearance-switch-thumb" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
