import { useId } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/ui/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/ui/components/ui/select";
import { hapticTap, supportsHaptics } from "@/lib/platform";
import {
  BORDER_CONTRASTS,
  CONTRAST_COLORS,
  CONTRASTS,
  DEFAULT_BORDER_CONTRAST,
  DEFAULT_CONTRAST,
  DEFAULT_CONTRAST_COLOR,
  TEXT_SIZE_OPTIONS,
  setHapticsEnabled,
} from "@/ui/lib/appearance";
import { useLiveReducedMotion } from "@/ui/lib/motion";
import { useHapticsEnabled, useTheme } from "@/ui/hooks/use-theme";
import "./appearance-settings.css";
import "./ui/switch.css";

const TEXT_SIZE_ITEMS = TEXT_SIZE_OPTIONS.map((size) => ({
  value: String(size),
  label: `${size} px`,
}));

/** Text size: one compact dropdown of pixel sizes. */
export function TextSizeControl() {
  const { textSize, setTextSize } = useTheme();
  const id = useId();
  const titleId = `${id}-title`;
  return (
    <section
      id="setting-text-size"
      className="appearance-section"
      aria-labelledby={titleId}
    >
      <div className="text-size-row">
        <h3 id={titleId} className="appearance-legend">
          Text size
        </h3>
        <Select
          items={TEXT_SIZE_ITEMS}
          value={String(textSize)}
          onValueChange={(value) => {
            if (value !== null) setTextSize(Number(value));
          }}
          sheetTitle="Text size"
          searchable={false}
        >
          <SelectTrigger
            className="text-size-select"
            aria-labelledby={titleId}
            layout="content"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TEXT_SIZE_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </section>
  );
}

type ChoiceOption<T extends string> = {
  value: T;
  label: string;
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
  return (
    <fieldset className="contrast-group">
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
    </fieldset>
  );
}

function ContrastColorOption({
  option,
  checked,
  onSelect,
}: {
  option: (typeof CONTRAST_COLORS)[number];
  checked: boolean;
  onSelect: (value: (typeof CONTRAST_COLORS)[number]["value"]) => void;
}) {
  return (
    <label className="contrast-color-option">
      <input
        type="radio"
        name="appearance-contrast-color"
        value={option.value}
        checked={checked}
        onChange={() => onSelect(option.value)}
        className="sr-only"
      />
      <span
        className="contrast-swatch"
        data-color={option.value}
        aria-hidden="true"
      />
      <span>{option.label}</span>
    </label>
  );
}

/** App contrast, border contrast and contrast color. */
export function ContrastSettings() {
  const {
    contrast,
    setContrast,
    borderContrast,
    setBorderContrast,
    contrastColor,
    setContrastColor,
    resetContrast,
  } = useTheme();
  const id = useId();
  const changed =
    contrast !== DEFAULT_CONTRAST ||
    borderContrast !== DEFAULT_BORDER_CONTRAST ||
    contrastColor !== DEFAULT_CONTRAST_COLOR;
  return (
    <section
      id="setting-contrast"
      className="appearance-section"
      aria-labelledby={`${id}-title`}
    >
      <div className="appearance-section-head">
        <h3 id={`${id}-title`} className="appearance-legend sr-only">
          Contrast
        </h3>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="appearance-reset ml-auto"
          disabled={!changed}
          onClick={resetContrast}
        >
          <RotateCcw aria-hidden="true" />
          Reset contrast
        </Button>
      </div>
      <p className="appearance-hint">Saved on this device.</p>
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
        <fieldset className="contrast-group">
          <legend className="contrast-group-title">Contrast color</legend>
          <div className="contrast-colors">
            {CONTRAST_COLORS.map((option) => (
              <ContrastColorOption
                key={option.value}
                option={option}
                checked={contrastColor === option.value}
                onSelect={setContrastColor}
              />
            ))}
          </div>
        </fieldset>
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
      {supported ? (
        reducedMotion ? (
          <p className="appearance-hint">
            Light taps pause while the device asks for reduced motion; alerts
            still vibrate.
          </p>
        ) : null
      ) : (
        <p className="appearance-hint">
          Not available in this browser or device.
        </p>
      )}
      <div className="contrast-panel">
        <div className="contrast-group contrast-switch-row">
          <p id={`${id}-state`} className="contrast-group-title min-w-0 flex-1">
            {supported ? (hapticsEnabled ? "On" : "Off") : "Unavailable"}
          </p>
          <button
            type="button"
            role="switch"
            className="ui-switch"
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
            <span className="ui-switch-thumb" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
