import { useId, type CSSProperties } from "react";
import { Check } from "lucide-react";
import { hapticTap, supportsHaptics } from "@/lib/platform";
import { SettingsGroup, SettingsRow } from "@/ui/components/settings-group";
import { Button } from "@/ui/components/ui/button";
import {
  SlidingChoiceGroup,
  SlidingChoiceIndicator,
} from "@/ui/components/ui/sliding-choice";
import { Stepper } from "@/ui/components/ui/stepper";
import { Switch } from "@/ui/components/ui/switch";
import { THEME_OPTIONS } from "@/ui/components/ui/theme-select";
import { SKINS, useHapticsEnabled, useTheme } from "@/ui/hooks/use-theme";
import {
  CONTRAST_COLORS,
  CONTRAST_STEP,
  DEFAULT_CONTRAST,
  DEFAULT_CONTRAST_COLOR,
  MAX_CONTRAST,
  MAX_TEXT_SIZE,
  MIN_BORDER_CONTRAST,
  MIN_CONTRAST,
  MIN_TEXT_SIZE,
  TEXT_SIZE_STEP,
  setHapticsEnabled,
  type ContrastColor,
} from "@/ui/lib/appearance";
import { useLiveReducedMotion } from "@/ui/lib/motion";
import "./appearance-settings.css";

const formatPercent = (value: number) => `${value}%`;

/** Color mode as one segmented choice. */
function ModeChoice({ labelledBy }: { labelledBy: string }) {
  const { preference, setTheme } = useTheme();
  return (
    <SlidingChoiceGroup
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="segmented-choice mode-options"
    >
      {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
        <label key={value} className="mode-option" data-choice-item="">
          <input
            type="radio"
            name="appearance-mode"
            value={value}
            checked={preference === value}
            onChange={() => setTheme(value)}
            className="sr-only"
          />
          <SlidingChoiceIndicator active={preference === value} />
          <Icon aria-hidden />
          <span>{label}</span>
        </label>
      ))}
    </SlidingChoiceGroup>
  );
}

/** A row of color discs; the chosen one carries a ring and a tick. */
function ColorDiscs<T extends string>({
  labelledBy,
  name,
  options,
  value,
  onChange,
  discProps,
}: {
  labelledBy: string;
  name: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  discProps: (value: T) => { "data-skin"?: string; "data-color"?: string };
}) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className="color-discs"
      style={{ "--disc-count": options.length } as CSSProperties}
    >
      {options.map((option) => (
        <label
          key={option.value}
          className="color-disc-option"
          title={option.label}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            aria-label={option.label}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            className="sr-only"
          />
          <span
            className="color-disc"
            aria-hidden="true"
            {...discProps(option.value)}
          >
            {value === option.value && <Check />}
          </span>
        </label>
      ))}
    </div>
  );
}

const labelOf = <T extends string>(
  options: readonly { value: T; label: string }[],
  value: T,
) => options.find((option) => option.value === value)?.label;

function ContrastSettings() {
  const {
    contrast,
    setContrast,
    borderContrast,
    setBorderContrast,
    contrastColor,
    setContrastColor,
    resetContrast,
  } = useTheme();
  const colorId = useId();
  const changed =
    contrast !== DEFAULT_CONTRAST ||
    borderContrast !== DEFAULT_CONTRAST ||
    contrastColor !== DEFAULT_CONTRAST_COLOR;
  return (
    <SettingsGroup
      id="setting-contrast"
      title="Contrast"
      action={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!changed}
          onClick={resetContrast}
        >
          Reset
        </Button>
      }
    >
      <SettingsRow label="App contrast">
        <Stepper
          label="App contrast"
          value={contrast}
          min={MIN_CONTRAST}
          max={MAX_CONTRAST}
          step={CONTRAST_STEP}
          format={formatPercent}
          onChange={setContrast}
        />
      </SettingsRow>
      <SettingsRow label="Border contrast">
        <Stepper
          label="Border contrast"
          value={borderContrast}
          min={MIN_BORDER_CONTRAST}
          max={MAX_CONTRAST}
          step={CONTRAST_STEP}
          format={formatPercent}
          onChange={setBorderContrast}
        />
      </SettingsRow>
      <SettingsRow
        label="Contrast color"
        labelId={colorId}
        hint={labelOf(CONTRAST_COLORS, contrastColor)}
        stack
      >
        <ColorDiscs<ContrastColor>
          labelledBy={colorId}
          name="appearance-contrast-color"
          options={CONTRAST_COLORS}
          value={contrastColor}
          onChange={setContrastColor}
          discProps={(color) => ({ "data-color": color })}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}

/** Settings, Appearance: the design, the text size and the contrast. */
export function AppearanceSettings() {
  const { skin, setSkin, textSize, setTextSize } = useTheme();
  const modeId = useId();
  const themeId = useId();
  return (
    <div className="settings-stack">
      <SettingsGroup title="Design">
        <SettingsRow
          id="setting-color-mode"
          label="Color mode"
          labelId={modeId}
          stack
        >
          <ModeChoice labelledBy={modeId} />
        </SettingsRow>
        <SettingsRow
          id="setting-theme"
          label="Theme"
          labelId={themeId}
          hint={labelOf(SKINS, skin)}
        >
          <ColorDiscs
            labelledBy={themeId}
            name="appearance-skin"
            options={SKINS}
            value={skin}
            onChange={setSkin}
            discProps={(value) => ({ "data-skin": value })}
          />
        </SettingsRow>
        <SettingsRow id="setting-text-size" label="Text size">
          <Stepper
            label="Text size"
            value={textSize}
            min={MIN_TEXT_SIZE}
            max={MAX_TEXT_SIZE}
            step={TEXT_SIZE_STEP}
            onChange={setTextSize}
          />
        </SettingsRow>
      </SettingsGroup>
      <ContrastSettings />
    </div>
  );
}

/** Light vibration on taps, scans and alerts. A host without vibration gets a
 *  disabled switch and a plain note, so the setting never advertises feedback
 *  that cannot fire. */
export function HapticSettings() {
  const hapticsEnabled = useHapticsEnabled();
  const reducedMotion = useLiveReducedMotion();
  const supported = supportsHaptics();
  const labelId = useId();
  return (
    <SettingsRow
      id="setting-haptics"
      label="Haptic feedback"
      labelId={labelId}
      hint={
        !supported
          ? "Not available in this browser or device."
          : reducedMotion
            ? "Light taps pause while the device asks for reduced motion; alerts still vibrate."
            : "Vibrates on taps, scans and alerts."
      }
    >
      <Switch
        aria-labelledby={labelId}
        checked={supported && hapticsEnabled}
        disabled={!supported}
        onCheckedChange={(next) => {
          setHapticsEnabled(next);
          if (next) hapticTap();
        }}
      />
    </SettingsRow>
  );
}
